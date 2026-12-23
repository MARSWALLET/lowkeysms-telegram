const axios = require('axios');
const CryptoJS = require('crypto-js');
const config = require('../config');

// In-memory token cache: telegramId -> { token, user, cachedAt }
const userSessions = new Map();
const userToTelegramMap = new Map(); // userId -> telegramId

const api = axios.create({
    baseURL: config.BACKEND_API_URL,
    timeout: 15000,
    headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'LowkeySMS-Telegram-Bot/1.0'
    }
});

// ── Transparent API Encryption & Decryption Interceptors ────────────────────
api.interceptors.request.use((reqConfig) => {
    if (config.ENABLE_API_ENCRYPTION && config.API_ENCRYPTION_KEY && reqConfig.data && typeof reqConfig.data === 'object') {
        try {
            const jsonString = JSON.stringify(reqConfig.data);
            const encrypted = CryptoJS.AES.encrypt(jsonString, config.API_ENCRYPTION_KEY).toString();
            reqConfig.data = { payload: encrypted };
        } catch (err) {
            console.error('[API Encryption] Failed to encrypt outgoing payload:', err.message);
        }
    }
    return reqConfig;
});

api.interceptors.response.use(
    (response) => {
        if (response.data && response.data.payload && typeof response.data.payload === 'string' && config.API_ENCRYPTION_KEY) {
            try {
                const bytes = CryptoJS.AES.decrypt(response.data.payload, config.API_ENCRYPTION_KEY);
                const decryptedString = bytes.toString(CryptoJS.enc.Utf8);
                if (decryptedString) {
                    response.data = JSON.parse(decryptedString);
                }
            } catch (err) {
                console.error('[API Encryption] Failed to decrypt response payload:', err.message);
            }
        }
        return response;
    },
    async (error) => {
        // Decrypt error response payload if encrypted
        if (error.response && error.response.data && error.response.data.payload && typeof error.response.data.payload === 'string' && config.API_ENCRYPTION_KEY) {
            try {
                const bytes = CryptoJS.AES.decrypt(error.response.data.payload, config.API_ENCRYPTION_KEY);
                const decryptedString = bytes.toString(CryptoJS.enc.Utf8);
                if (decryptedString) {
                    error.response.data = JSON.parse(decryptedString);
                }
            } catch (err) {
                // Keep raw response data on decryption failure
            }
        }

        const originalRequest = error.config;
        // Auto-refresh expired JWT token silently and retry request
        if (error.response && error.response.status === 401 && !originalRequest._retry && originalRequest.headers?.Authorization) {
            originalRequest._retry = true;
            const failedToken = originalRequest.headers.Authorization.replace(/^Bearer\s+/i, '');
            
            let matchedTelegramId = null;
            for (const [tId, sess] of userSessions.entries()) {
                if (sess.token === failedToken) {
                    matchedTelegramId = tId;
                    break;
                }
            }

            if (matchedTelegramId) {
                userSessions.delete(matchedTelegramId); // Clear stale session
                const freshSession = await getUserSession(matchedTelegramId);
                if (freshSession && freshSession.token) {
                    originalRequest.headers.Authorization = `Bearer ${freshSession.token}`;
                    return api(originalRequest); // Retry failed call with fresh token
                }
            }
        }
        return Promise.reject(error);
    }
);

/**
 * Get or fetch an active user session token for a Telegram user
 */
async function getUserSession(telegramId) {
    const cached = userSessions.get(String(telegramId));
    if (cached && cached.token && (Date.now() - cached.cachedAt < 1000 * 60 * 2)) {
        return cached;
    }

    try {
        const response = await api.get(`/api/auth/telegram/user/${telegramId}`, {
            headers: {
                'x-bot-secret': config.BOT_INTERNAL_SECRET
            }
        });

        if (response.data && response.data.success && response.data.isLinked) {
            const session = {
                token: response.data.token,
                user: response.data.user,
                cachedAt: Date.now()
            };
            userSessions.set(String(telegramId), session);
            if (response.data.user && (response.data.user.id || response.data.user._id)) {
                userToTelegramMap.set(String(response.data.user.id || response.data.user._id), String(telegramId));
            }
            return session;
        }
        clearSession(telegramId);
        return null;
    } catch (error) {
        clearSession(telegramId);
        if (error.response && error.response.status === 404) {
            return null;
        }
        console.error(`[API] Error fetching session for Telegram ID ${telegramId}:`, error.message);
        return null;
    }
}

/**
 * Save newly verified session to cache
 */
function setSession(telegramId, token, user) {
    clearSession(telegramId);
    userSessions.set(String(telegramId), {
        token,
        user,
        cachedAt: Date.now()
    });
    if (user && (user.id || user._id)) {
        userToTelegramMap.set(String(user.id || user._id), String(telegramId));
    }
}

/**
 * Clear session from cache upon unlinking or logout
 */
function clearSession(telegramId) {
    const cached = userSessions.get(String(telegramId));
    if (cached && cached.user && (cached.user.id || cached.user._id)) {
        userToTelegramMap.delete(String(cached.user.id || cached.user._id));
    }
    userSessions.delete(String(telegramId));
}

function getTelegramIdByUserId(userId) {
    return userToTelegramMap.get(String(userId));
}

// ── API Methods ─────────────────────────────────────────────────────────────

/**
 * Verify link token and connect Telegram user
 */
async function verifyLink(token, telegramId, telegramUsername, telegramFirstName) {
    clearSession(telegramId);
    console.log(`[Bot API Client] POST /api/auth/telegram/verify-link with token="${token}", telegramId="${telegramId}" to ${config.BACKEND_API_URL}`);
    try {
        const response = await api.post('/api/auth/telegram/verify-link', {
            token,
            telegramId: String(telegramId),
            telegramUsername,
            telegramFirstName
        });
        console.log(`[Bot API Client] Link verification HTTP ${response.status}:`, response.data);
        if (response.data && response.data.success) {
            setSession(telegramId, response.data.token, response.data.user);
        }
        return response.data;
    } catch (err) {
        console.error(`[Bot API Client] Error calling /api/auth/telegram/verify-link:`, {
            status: err.response?.status,
            data: err.response?.data,
            message: err.message
        });
        throw err;
    }
}

/**
 * Fetch available countries
 */
async function getCountries() {
    const response = await api.get('/api/numbers/countries');
    return response.data;
}

/**
 * Fetch available services for a specific country
 */
async function getServices(countryCode) {
    const response = await api.get('/api/numbers/available', {
        params: { country: countryCode }
    });
    return response.data;
}

/**
 * Fetch calculated price for a country + service in user's currency (USD / NGN)
 */
async function getPrice(country, service, currency = 'USD', token = null) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const response = await api.get('/api/numbers/price', {
        params: { country, service, currency },
        headers
    });
    return response.data;
}

/**
 * Purchase a one-time number
 */
async function purchaseNumber(token, { country, service, serviceName, pricing_option = 0 }) {
    const response = await api.post('/api/numbers/purchase', {
        country,
        service,
        serviceName,
        pricing_option
    }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Check if OTP has arrived for a number
 */
async function checkOtp(token, numberId) {
    const response = await api.get(`/api/numbers/${numberId}/check-otp`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Cancel number order and trigger refund
 */
async function cancelNumber(token, numberId) {
    const response = await api.post(`/api/numbers/${numberId}/cancel`, {}, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch active numbers and rentals for user
 */
async function getMyNumbers(token) {
    const response = await api.get('/api/numbers/my-numbers', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch detailed number information including all received messages
 */
async function getNumberDetail(token, numberId) {
    const response = await api.get(`/api/numbers/${numberId}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

// ── Rental Endpoints ────────────────────────────────────────────────────────

/**
 * Fetch available long-term rental options and pricing
 */
async function getRentalOptions(token, countryCode = 'US', currency = 'USD') {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const response = await api.get('/api/numbers/rentals/options', {
        params: { countryCode, currency },
        headers
    });
    return response.data;
}

/**
 * Purchase a long-term rental number
 */
async function purchaseRental(token, { rentalId, days, serviceId = 'all', country = 'US' }) {
    const response = await api.post('/api/numbers/rentals/purchase', {
        rentalId,
        days,
        serviceId,
        country
    }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Extend rental duration
 */
async function extendRental(token, { rentalId, days }) {
    const response = await api.post('/api/numbers/rentals/extend', {
        rentalId,
        days
    }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Toggle auto-renew on rental
 */
async function toggleRentalAutoRenew(token, rentalId) {
    const response = await api.post(`/api/numbers/rentals/${rentalId}/auto-renew`, {}, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch user profile & balances
 */
async function getProfile(token) {
    const response = await api.get('/api/auth/profile', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

// ── Telecom & Rental Credits ────────────────────────────────────────────────

/**
 * Fetch telecom credits balance
 */
async function getCreditBalance(token) {
    const response = await api.get('/api/numbers/credits/balance', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Top up telecom credits from main wallet (USD or NGN)
 */
async function topupCredits(token, amount) {
    const response = await api.post('/api/numbers/credits/topup', { amount }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch credit transaction history
 */
async function getCreditHistory(token) {
    const response = await api.get('/api/numbers/credits/history', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Get user's dedicated Naira virtual bank account
 */
async function getVirtualBankAccount(token) {
    const response = await api.get('/api/payments/virtual-account', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch recent wallet transactions
 */
async function getWalletTransactions(token, limit = 8) {
    const response = await api.get('/api/wallet/transactions', {
        params: { limit, page: 1 },
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch user's purchased eSIMs
 */
async function getMyEsims(token) {
    const response = await api.get('/api/esim/my-esims', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch active featured promo offers
 */
async function getFeaturedOffers(token) {
    const response = await api.get('/api/offers/featured', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Purchase a featured offer
 */
async function purchaseOffer(token, offerId) {
    const response = await api.post('/api/offers/purchase', { offerId }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Fetch USA Server 1 / Cheap SMS services
 */
async function getCheapServices(token, country = 'US') {
    const response = await api.get('/api/cheap/services', {
        params: { country },
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Purchase a USA Server 1 / Cheap SMS number
 */
async function purchaseCheapNumber(token, { country = 'US', service, serviceName }) {
    const response = await api.post('/api/cheap/purchase', { country, service, serviceName }, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Check status / OTP for a Cheap SMS order
 */
async function checkCheapStatus(token, orderId) {
    const response = await api.get(`/api/cheap/status/${orderId}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Cancel a Cheap SMS order
 */
async function cancelCheapOrder(token, orderId) {
    const response = await api.post(`/api/cheap/cancel/${orderId}`, {}, {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

/**
 * Unlink Telegram account
 */
async function unlinkAccount(token) {
    const response = await api.delete('/api/auth/telegram/unlink', {
        headers: { Authorization: `Bearer ${token}` }
    });
    return response.data;
}

module.exports = {
    api,
    FRONTEND_URL: config.FRONTEND_URL,
    getUserSession,
    setSession,
    clearSession,
    verifyLink,
    getCountries,
    getServices,
    getPrice,
    purchaseNumber,
    checkOtp,
    cancelNumber,
    getMyNumbers,
    getNumberDetail,
    getRentalOptions,
    purchaseRental,
    extendRental,
    toggleRentalAutoRenew,
    getCreditBalance,
    topupCredits,
    getCreditHistory,
    getVirtualBankAccount,
    getWalletTransactions,
    getMyEsims,
    getFeaturedOffers,
    purchaseOffer,
    getCheapServices,
    purchaseCheapNumber,
    checkCheapStatus,
    cancelCheapOrder,
    getProfile,
    unlinkAccount,
    getTelegramIdByUserId
};
