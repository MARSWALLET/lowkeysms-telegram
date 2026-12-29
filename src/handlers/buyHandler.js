const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const { formatMoney, getCountryFlag, getRemainingTime, escapeHtml } = require('../utils/formatters');
const { getActiveNumberKeyboard, getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');
const { identifyUser } = require('../socket/socketClient');

// Interactive search prompt state: telegramId -> { mode: 'country' | 'service', countryCode?: string, expiresAt: number }
const pendingSearches = new Map();

// Popular default countries for instant quick-select
const POPULAR_COUNTRIES = [
    { code: 'US', name: 'United States' },
    { code: 'GB', name: 'United Kingdom' },
    { code: 'CA', name: 'Canada' },
    { code: 'NG', name: 'Nigeria' },
    { code: 'NL', name: 'Netherlands' },
    { code: 'DE', name: 'Germany' },
    { code: 'FR', name: 'France' },
    { code: 'BR', name: 'Brazil' },
    { code: 'IN', name: 'India' },
    { code: 'ID', name: 'Indonesia' },
    { code: 'KE', name: 'Kenya' },
    { code: 'ZA', name: 'South Africa' }
];

// In-memory caches for services and active orders
const serviceNameCache = new Map(); // `${countryCode}_${serviceId}` -> serviceName
const countryServicesCache = new Map(); // countryCode -> { services: [], timestamp: number }
const activeOrders = new Map(); // numberId -> { chatId, messageId, phoneNumber, serviceName, countryCode, expiresAt, userId }

/**
 * Fetch and cache services for a specific country
 */
async function fetchCountryServices(countryCode) {
    const cached = countryServicesCache.get(countryCode);
    if (cached && (Date.now() - cached.timestamp < 1000 * 60 * 10)) {
        return cached.services;
    }

    try {
        const raw = await apiClient.getServices(countryCode);
        let serviceList = [];
        if (Array.isArray(raw)) {
            serviceList = raw;
        } else if (raw && Array.isArray(raw.data)) {
            serviceList = raw.data;
        } else if (raw && typeof raw === 'object') {
            const firstKey = Object.keys(raw)[0];
            if (firstKey && Array.isArray(raw[firstKey])) {
                serviceList = raw[firstKey];
            }
        }

        const normalized = serviceList.map(s => {
            const id = String(s.ID || s.id || s.name);
            const name = s.name || id;
            serviceNameCache.set(`${countryCode}_${id}`, name);
            return {
                id,
                name,
                favourite: s.favourite ?? 0,
                successRate: s.successRate ?? null
            };
        });

        // Sort favourites first, then alphabetical by name
        normalized.sort((a, b) => {
            if (b.favourite !== a.favourite) return b.favourite - a.favourite;
            return a.name.localeCompare(b.name);
        });

        countryServicesCache.set(countryCode, {
            services: normalized,
            timestamp: Date.now()
        });

        return normalized;
    } catch (error) {
        console.error(`Error fetching services for country ${countryCode}:`, error);
        return [];
    }
}

/**
 * Get human-readable service name by country and service ID
 */
async function getServiceName(countryCode, serviceId) {
    const cacheKey = `${countryCode}_${serviceId}`;
    if (serviceNameCache.has(cacheKey)) {
        return serviceNameCache.get(cacheKey);
    }

    // Try fetching country services to populate cache
    const services = await fetchCountryServices(countryCode);
    const matched = services.find(s => String(s.id) === String(serviceId));
    if (matched) {
        return matched.name;
    }

    return `Service (${serviceId})`;
}

/**
 * Entry: Step 1 - Country Selection
 */
async function handleBuyMenu(ctx) {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply(
            '⚠️ *You must link your LowkeySMS account before purchasing numbers.*\n\n' +
            'Please register on our website or link your existing account below:',
            {
                parse_mode: 'Markdown',
                ...getUnlinkedKeyboard()
            }
        );
    }

    identifyUser(session.user.id);

    // Build country selection buttons (3 per row)
    const buttons = [];
    for (let i = 0; i < POPULAR_COUNTRIES.length; i += 3) {
        const row = [
            Markup.button.callback(
                `${getCountryFlag(POPULAR_COUNTRIES[i].code)} ${POPULAR_COUNTRIES[i].code}`,
                `buy_country_${POPULAR_COUNTRIES[i].code}`
            )
        ];
        if (POPULAR_COUNTRIES[i + 1]) {
            row.push(
                Markup.button.callback(
                    `${getCountryFlag(POPULAR_COUNTRIES[i + 1].code)} ${POPULAR_COUNTRIES[i + 1].code}`,
                    `buy_country_${POPULAR_COUNTRIES[i + 1].code}`
                )
            );
        }
        if (POPULAR_COUNTRIES[i + 2]) {
            row.push(
                Markup.button.callback(
                    `${getCountryFlag(POPULAR_COUNTRIES[i + 2].code)} ${POPULAR_COUNTRIES[i + 2].code}`,
                    `buy_country_${POPULAR_COUNTRIES[i + 2].code}`
                )
            );
        }
        buttons.push(row);
    }

    buttons.push([
        Markup.button.callback('🔍 Search Country', 'action_search_country'),
        Markup.button.callback('🌐 All Countries', 'action_all_countries')
    ]);
    buttons.push([
        Markup.button.callback('🔥 Offers & USA Cheap', 'action_offers_menu'),
        Markup.button.callback('🏠 Main Menu', 'action_main_menu')
    ]);

    const text =
        `🌍 *Step 1: Choose a Country*\n\n` +
        `Select a country below, tap *🔍 Search Country*, or type \`/buy whatsapp\` / \`/buy us openai\` for instant lookup:`;

    if (ctx.callbackQuery) {
        await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
    } else {
        await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
    }
}

/**
 * Step 2: Service Selection for selected country (Paginated with Real Services)
 */
async function handleCountrySelected(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const countryCode = ctx.match[1];
    const page = ctx.match[2] !== undefined ? parseInt(ctx.match[2]) : 0;
    const pageSize = 9;
    const flag = getCountryFlag(countryCode);

    if (ctx.callbackQuery && page === 0) {
        await ctx.editMessageText(`⏳ *Loading available services for ${flag} ${countryCode}...*`, { parse_mode: 'Markdown' });
    }

    try {
        const serviceList = await fetchCountryServices(countryCode);

        if (serviceList.length === 0) {
            return ctx.editMessageText(
                `❌ *No services currently available for ${flag} ${countryCode}.*\nPlease choose another country.`,
                {
                    parse_mode: 'Markdown',
                    ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Choose Another Country', 'action_buy_menu')]])
                }
            );
        }

        const totalPages = Math.max(1, Math.ceil(serviceList.length / pageSize));
        const currentPage = Math.min(Math.max(0, page), totalPages - 1);
        const startIdx = currentPage * pageSize;
        const pageItems = serviceList.slice(startIdx, startIdx + pageSize);

        // 3 buttons per row for sleek, compact layout
        const buttons = [];
        for (let i = 0; i < pageItems.length; i += 3) {
            const s1 = pageItems[i];
            const row = [Markup.button.callback(s1.name, `buy_srv_${countryCode}_${s1.id}`)];

            if (pageItems[i + 1]) {
                const s2 = pageItems[i + 1];
                row.push(Markup.button.callback(s2.name, `buy_srv_${countryCode}_${s2.id}`));
            }
            if (pageItems[i + 2]) {
                const s3 = pageItems[i + 2];
                row.push(Markup.button.callback(s3.name, `buy_srv_${countryCode}_${s3.id}`));
            }
            buttons.push(row);
        }

        // Pagination Navigation Row
        const navRow = [];
        if (currentPage > 0) {
            navRow.push(Markup.button.callback('◀️ Prev', `buy_country_page_${countryCode}_${currentPage - 1}`));
        }
        navRow.push(Markup.button.callback(`📄 ${currentPage + 1}/${totalPages}`, 'noop'));
        if (currentPage < totalPages - 1) {
            navRow.push(Markup.button.callback('Next ▶️', `buy_country_page_${countryCode}_${currentPage + 1}`));
        }
        buttons.push(navRow);

        buttons.push([
            Markup.button.callback('🔍 Search Service', `search_srv_${countryCode}`),
            Markup.button.callback('🔙 Change Country', 'action_buy_menu')
        ]);
        buttons.push([
            Markup.button.callback('🏠 Main Menu', 'action_main_menu')
        ]);

        const text =
            `${flag} *Selected Country:* \`${countryCode}\`\n\n` +
            `📱 *Step 2: Choose a Service* (Page ${currentPage + 1} of ${totalPages})\n` +
            `Select which service/platform you want to verify:`;

        await ctx.editMessageText(text, {
            parse_mode: 'Markdown',
            ...Markup.inlineKeyboard(buttons)
        });
    } catch (error) {
        console.error('Service loading error:', error);
        await ctx.editMessageText(
            `❌ *Could not load services for ${countryCode}:*\n${error.response?.data?.message || error.message}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back to Countries', 'action_buy_menu')]])
            }
        );
    }
}

/**
 * Step 3: Fetch Live Price & Show Confirmation Card
 */
async function handleServiceSelected(ctx) {
    await ctx.answerCbQuery();
    const countryCode = ctx.match[1];
    const serviceId = ctx.match[2];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session) {
        return ctx.reply('⚠️ Session expired. Please /start again.', getUnlinkedKeyboard());
    }

    const flag = getCountryFlag(countryCode);
    const serviceName = await getServiceName(countryCode, serviceId);

    await ctx.editMessageText(`⏳ *Fetching live pricing for ${serviceName}...*`, { parse_mode: 'Markdown' });

    try {
        const userCurrency = session.user?.currency || 'USD';
        const priceData = await apiClient.getPrice(countryCode, serviceId, userCurrency, session.token);

        const price = priceData.price || priceData.rate || 0;
        const formattedPrice = formatMoney(price, userCurrency);

        // Check if user has sufficient funds
        const balanceField = userCurrency.toLowerCase() === 'ngn' ? 'ngn' : 'usd';
        const currentBalance = session.user?.balances?.[balanceField] || 0;
        const hasEnough = currentBalance >= price;

        let confirmationText =
            `🛒 *Order Summary*\n\n` +
            `🏳️ *Country:* ${flag} \`${countryCode}\`\n` +
            `📱 *Service:* *${serviceName}*\n` +
            `💵 *Price:* *${formattedPrice}*\n` +
            `💰 *Your ${userCurrency} Balance:* \`${formatMoney(currentBalance, userCurrency)}\`\n\n`;

        const keyboard = [];

        if (hasEnough) {
            confirmationText += `✅ *Ready to purchase!* Click confirm below:`;
            keyboard.push([
                Markup.button.callback(
                    `⚡ Confirm Purchase (${formattedPrice})`,
                    `confirm_buy_${countryCode}_${serviceId}`
                )
            ]);
        } else {
            confirmationText += `⚠️ *Insufficient ${userCurrency} Balance!*\nPlease top up your wallet to complete this order.`;
            keyboard.push([
                Markup.button.url('💳 Top up Wallet', `${apiClient.FRONTEND_URL || 'https://lowkeysms.com'}/dashboard/wallet`)
            ]);
        }

        keyboard.push([
            Markup.button.callback('🔙 Back to Services', `buy_country_${countryCode}`),
            Markup.button.callback('❌ Cancel', 'action_main_menu')
        ]);

        await ctx.editMessageText(confirmationText, {
            parse_mode: 'Markdown',
            ...Markup.inlineKeyboard(keyboard)
        });
    } catch (error) {
        console.error('Price fetch error:', error);
        await ctx.editMessageText(
            `❌ *Could not fetch pricing for ${serviceName}:*\n${error.response?.data?.message || error.message}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back to Services', `buy_country_${countryCode}`)]])
            }
        );
    }
}

/**
 * Step 4: Execute Purchase & Display Live Waiting Card
 */
async function handleConfirmPurchase(ctx) {
    await ctx.answerCbQuery('Purchasing number...');
    const countryCode = ctx.match[1];
    const serviceId = ctx.match[2];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session) {
        return ctx.reply('⚠️ Session expired. Please /start again.', getUnlinkedKeyboard());
    }

    const serviceName = await getServiceName(countryCode, serviceId);

    await ctx.editMessageText(`⚡ *Reserving number for ${serviceName}... Please wait a moment.*`, { parse_mode: 'Markdown' });

    try {
        const result = await apiClient.purchaseNumber(session.token, {
            country: countryCode,
            service: serviceId,
            serviceName: serviceName
        });

        if (result.success && result.data) {
            const num = result.data;
            const numberId = num.id || num._id;
            const phone = num.phoneNumber || 'Generated';
            const expiresAt = num.expiresAt || new Date(Date.now() + 15 * 60 * 1000);
            const remaining = getRemainingTime(expiresAt);

            const cardText =
                `🎉 <b>Number Purchased Successfully!</b>\n\n` +
                `📱 <b>Phone Number:</b> <code>${escapeHtml(phone)}</code> <i>(Tap to copy)</i>\n` +
                `🏢 <b>Service:</b> ${escapeHtml(serviceName)} (${getCountryFlag(countryCode)} ${escapeHtml(countryCode)})\n` +
                `⏳ <b>Status:</b> 🟡 <b>Waiting for SMS...</b> (Expires in ${escapeHtml(remaining)})\n\n` +
                `<i>Use this number on ${escapeHtml(serviceName)}. As soon as the verification code arrives, it will appear here automatically in real-time.</i>`;

            const sentMessage = await ctx.editMessageText(cardText, {
                parse_mode: 'HTML',
                ...getActiveNumberKeyboard(numberId, countryCode, serviceId)
            });

            // Register active order for real-time Socket.io automatic updates
            activeOrders.set(String(numberId), {
                chatId: ctx.chat.id,
                messageId: sentMessage.message_id,
                phoneNumber: phone,
                serviceName: serviceName,
                serviceId: String(serviceId),
                countryCode,
                expiresAt,
                userId: session.user.id
            });
        } else {
            throw new Error(result.message || 'Purchase could not be completed.');
        }
    } catch (error) {
        const errorMsg = error.response?.data?.message || error.message || 'Purchase failed';
        await ctx.editMessageText(
            `❌ *Purchase Failed:*\n${errorMsg}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔄 Try Again', `buy_srv_${countryCode}_${serviceId}`)],
                    [Markup.button.callback('🔙 Back to Services', `buy_country_${countryCode}`)],
                    [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                ])
            }
        );
    }
}

/**
 * Handle manual check OTP button
 */
async function handleCheckOtp(ctx) {
    const numberId = ctx.match[1];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session) return ctx.answerCbQuery('Session expired.');

    try {
        const res = await apiClient.checkOtp(session.token, numberId);
        const otps = res?.data?.otps || res?.otps || [];

        if (res?.success && otps.length > 0) {
            await ctx.answerCbQuery('✅ SMS received!').catch(() => {});

            const latestOtp = otps[otps.length - 1];
            const rawMessage = String(latestOtp.message || latestOtp.fullSms || latestOtp.text || '').trim();
            let rawCode = String(latestOtp.code || '').trim();
            if ((!rawCode || /^(message|new message|received)$/i.test(rawCode)) && rawMessage) {
                const match = rawMessage.match(/\b\d{4,8}\b/);
                if (match) rawCode = match[0];
            }

            const code = escapeHtml(rawCode || 'Received');
            const fullMessage = escapeHtml(rawMessage);
            const orderMeta = activeOrders.get(String(numberId));
            const kbRows = [];
            if (orderMeta?.countryCode && orderMeta?.serviceId) {
                kbRows.push([
                    Markup.button.callback(`🔁 Buy ${orderMeta.serviceName} Again`, `buy_srv_${orderMeta.countryCode}_${orderMeta.serviceId}`),
                    Markup.button.callback('📱 Buy Another', 'action_buy_menu')
                ]);
            } else {
                kbRows.push([Markup.button.callback('📱 Buy Another Number', 'action_buy_menu')]);
            }
            kbRows.push([Markup.button.callback('🏠 Main Menu', 'action_main_menu')]);

            const phoneLine = orderMeta?.phoneNumber ? `📱 <b>Number:</b> <code>${escapeHtml(orderMeta.phoneNumber)}</code>\n` : '';
            const serviceLine = orderMeta?.serviceName ? `🏢 <b>Service:</b> ${escapeHtml(orderMeta.serviceName)}\n` : '';
            const msgLine = fullMessage ? `📩 <b>Full SMS:</b>\n<code>${fullMessage}</code>\n\n` : '\n';

            await ctx.reply(
                `✅ <b>SMS Received for your number!</b>\n\n` +
                serviceLine +
                phoneLine +
                `🔑 <b>OTP Code:</b> <code>${code}</code> <i>(Tap to copy)</i>\n` +
                msgLine +
                `Thank you for using LowkeySMS!`,
                {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard(kbRows)
                }
            );

            if (orderMeta?.chatId && orderMeta?.messageId) {
                try {
                    await ctx.telegram.editMessageText(
                        orderMeta.chatId,
                        orderMeta.messageId,
                        null,
                        `✅ <b>SMS Received for ${escapeHtml(orderMeta.serviceName || 'Service')}!</b>\n\n` +
                        phoneLine +
                        serviceLine +
                        `🔑 <b>OTP Code:</b> <code>${code}</code> <i>(Tap to copy)</i>\n` +
                        (fullMessage ? `📩 <b>Full SMS:</b> <code>${fullMessage}</code>\n\n` : '\n') +
                        `✨ <b>Status:</b> Completed`,
                        {
                            parse_mode: 'HTML',
                            ...Markup.inlineKeyboard(kbRows)
                        }
                    );
                } catch (_) { /* ignore if already edited */ }
                activeOrders.delete(String(numberId));
            }
        } else {
            await ctx.answerCbQuery('⏳ No SMS received yet. Still waiting...', { show_alert: true }).catch(() => {});
        }
    } catch (error) {
        await ctx.answerCbQuery('Error checking OTP: ' + (error.response?.data?.message || error.message), { show_alert: true }).catch(() => {});
    }
}

/**
 * Handle Cancel and Refund button
 */
async function handleCancelNumber(ctx) {
    const numberId = ctx.match[1];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session) return ctx.answerCbQuery('Session expired.');

    await ctx.answerCbQuery('Cancelling number...');

    try {
        const orderMeta = activeOrders.get(String(numberId));
        const res = await apiClient.cancelNumber(session.token, numberId);
        activeOrders.delete(String(numberId));

        const kbRows = [];
        if (orderMeta?.countryCode && orderMeta?.serviceId) {
            kbRows.push([
                Markup.button.callback(`🔁 Try ${orderMeta.serviceName} Again`, `buy_srv_${orderMeta.countryCode}_${orderMeta.serviceId}`),
                Markup.button.callback('📱 Buy Another', 'action_buy_menu')
            ]);
        } else {
            kbRows.push([Markup.button.callback('📱 Buy Another Number', 'action_buy_menu')]);
        }
        kbRows.push([Markup.button.callback('🏠 Main Menu', 'action_main_menu')]);

        await ctx.editMessageText(
            `❌ <b>Number Cancelled &amp; Refunded</b>\n\n` +
            `${escapeHtml(res.message || 'Number has been cancelled and funds returned to your wallet.')}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard(kbRows)
            }
        );
    } catch (error) {
        await ctx.reply(`❌ <b>Could not cancel:</b> ${escapeHtml(error.response?.data?.message || error.message)}`, { parse_mode: 'HTML' });
    }
}

/**
 * Handle All Countries Paginated List
 */
async function handleAllCountries(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const page = ctx.match && ctx.match[1] ? parseInt(ctx.match[1]) : 0;
    const pageSize = 9;

    try {
        const raw = await apiClient.getCountries();
        let countryList = [];
        if (Array.isArray(raw)) countryList = raw;
        else if (raw && Array.isArray(raw.data)) countryList = raw.data;
        else if (raw && typeof raw === 'object') countryList = Object.values(raw);

        const totalPages = Math.ceil(countryList.length / pageSize);
        const startIdx = page * pageSize;
        const pageItems = countryList.slice(startIdx, startIdx + pageSize);

        const buttons = [];
        for (let i = 0; i < pageItems.length; i += 3) {
            const c1 = pageItems[i];
            const code1 = c1.short_name || c1.id || c1.code || 'US';
            const name1 = c1.name || code1;
            const row = [Markup.button.callback(`${getCountryFlag(code1)} ${name1}`, `buy_country_${code1}`)];

            if (pageItems[i + 1]) {
                const c2 = pageItems[i + 1];
                const code2 = c2.short_name || c2.id || c2.code || 'US';
                const name2 = c2.name || code2;
                row.push(Markup.button.callback(`${getCountryFlag(code2)} ${name2}`, `buy_country_${code2}`));
            }
            if (pageItems[i + 2]) {
                const c3 = pageItems[i + 2];
                const code3 = c3.short_name || c3.id || c3.code || 'US';
                const name3 = c3.name || code3;
                row.push(Markup.button.callback(`${getCountryFlag(code3)} ${name3}`, `buy_country_${code3}`));
            }
            buttons.push(row);
        }

        // Navigation row
        const navRow = [];
        if (page > 0) {
            navRow.push(Markup.button.callback('◀️ Prev', `all_countries_page_${page - 1}`));
        }
        navRow.push(Markup.button.callback(`📄 ${page + 1}/${totalPages || 1}`, 'noop'));
        if (page < totalPages - 1) {
            navRow.push(Markup.button.callback('Next ▶️', `all_countries_page_${page + 1}`));
        }
        buttons.push(navRow);

        buttons.push([
            Markup.button.callback('⭐ Top Countries', 'action_buy_menu'),
            Markup.button.callback('🏠 Main Menu', 'action_main_menu')
        ]);

        const text = `🌍 *All Available Countries* (Page ${page + 1} of ${totalPages || 1})\n\nSelect a country:`;

        if (ctx.callbackQuery) {
            await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
        } else {
            await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
        }
    } catch (error) {
        console.error('All countries error:', error);
        await ctx.reply(`❌ *Could not load countries:* ${error.response?.data?.message || error.message}`);
    }
}

/**
 * Prompt user to type a country name to search
 */
async function handleSearchCountryPrompt(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    pendingSearches.set(String(ctx.from.id), {
        mode: 'country',
        expiresAt: Date.now() + 3 * 60 * 1000
    });
    return ctx.reply(
        `🔍 <b>Search Country</b>\n\nType the name or code of the country you want (for example: <code>United Kingdom</code>, <code>Germany</code>, <code>Kenya</code>, or <code>US</code>):`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', 'action_buy_menu')]])
        }
    );
}

/**
 * Prompt user to type a service name to search inside a country
 */
async function handleSearchServicePrompt(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const countryCode = ctx.match[1];
    pendingSearches.set(String(ctx.from.id), {
        mode: 'service',
        countryCode,
        expiresAt: Date.now() + 3 * 60 * 1000
    });
    return ctx.reply(
        `🔍 <b>Search Service in ${getCountryFlag(countryCode)} ${escapeHtml(countryCode)}</b>\n\nType the app or platform name (for example: <code>WhatsApp</code>, <code>Telegram</code>, <code>OpenAI</code>, <code>Gmail</code>):`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back to Services', `buy_country_${countryCode}`)]])
        }
    );
}

/**
 * Execute a service search for a given country & query string
 */
async function showServiceSearchResults(ctx, countryCode, query) {
    const cleanQ = String(query || '').trim().toLowerCase();
    const serviceList = await fetchCountryServices(countryCode);
    const matches = serviceList.filter((s) => s.name.toLowerCase().includes(cleanQ)).slice(0, 12);
    const flag = getCountryFlag(countryCode);

    if (matches.length === 0) {
        return ctx.reply(
            `🔍 No services matching <b>"${escapeHtml(query)}"</b> found in ${flag} ${escapeHtml(countryCode)}.\n\nTry another keyword or browse all services:`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔍 Search Again', `search_srv_${countryCode}`)],
                    [Markup.button.callback('📋 Browse Services', `buy_country_${countryCode}`)]
                ])
            }
        );
    }

    const buttons = [];
    for (let i = 0; i < matches.length; i += 2) {
        const row = [Markup.button.callback(matches[i].name, `buy_srv_${countryCode}_${matches[i].id}`)];
        if (matches[i + 1]) {
            row.push(Markup.button.callback(matches[i + 1].name, `buy_srv_${countryCode}_${matches[i + 1].id}`));
        }
        buttons.push(row);
    }
    buttons.push([
        Markup.button.callback('🔍 Search Again', `search_srv_${countryCode}`),
        Markup.button.callback('🔙 Change Country', 'action_buy_menu')
    ]);

    return ctx.reply(
        `🔍 <b>Matches for "${escapeHtml(query)}" in ${flag} ${escapeHtml(countryCode)}</b> (${matches.length})\n\nTap a service to see live price:`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard(buttons)
        }
    );
}

/**
 * Execute a country search
 */
async function showCountrySearchResults(ctx, query) {
    const cleanQ = String(query || '').trim().toLowerCase();
    const raw = await apiClient.getCountries();
    let countryList = [];
    if (Array.isArray(raw)) countryList = raw;
    else if (raw && Array.isArray(raw.data)) countryList = raw.data;
    else if (raw && typeof raw === 'object') countryList = Object.values(raw);

    const matches = countryList
        .filter((c) => {
            const name = String(c.name || '').toLowerCase();
            const code = String(c.short_name || c.code || c.id || '').toLowerCase();
            return name.includes(cleanQ) || code === cleanQ;
        })
        .slice(0, 12);

    if (matches.length === 0) {
        return ctx.reply(
            `🔍 No countries found for <b>"${escapeHtml(query)}"</b>. Try again or browse popular countries:`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔍 Search Again', 'action_search_country')],
                    [Markup.button.callback('🌍 Popular Countries', 'action_buy_menu')]
                ])
            }
        );
    }

    const buttons = [];
    for (let i = 0; i < matches.length; i += 2) {
        const row = [];
        for (const c of [matches[i], matches[i + 1]].filter(Boolean)) {
            const code = c.short_name || c.code || c.id || 'US';
            const name = c.name || code;
            row.push(Markup.button.callback(`${getCountryFlag(code)} ${name}`, `buy_country_${code}`));
        }
        buttons.push(row);
    }
    buttons.push([Markup.button.callback('🔙 Popular Countries', 'action_buy_menu')]);

    return ctx.reply(
        `🔍 <b>Country matches for "${escapeHtml(query)}"</b>\n\nSelect a country:`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard(buttons)
        }
    );
}

/**
 * Quick /buy command handler supporting `/buy whatsapp` or `/buy us openai`
 */
async function handleBuyCommand(ctx) {
    const rawText = String(ctx.message?.text || '').trim();
    const parts = rawText.split(/\s+/).slice(1);
    if (parts.length === 0) {
        return handleBuyMenu(ctx);
    }

    const session = await apiClient.getUserSession(ctx.from.id);
    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }
    identifyUser(session.user.id || session.user._id);

    // `/buy us whatsapp` or `/buy gb telegram`
    if (parts.length >= 2 && /^[A-Za-z]{2}$/.test(parts[0])) {
        const countryCode = parts[0].toUpperCase();
        const serviceQuery = parts.slice(1).join(' ');
        return showServiceSearchResults(ctx, countryCode, serviceQuery);
    }

    // `/buy whatsapp` defaults to US (most popular) with quick country switch button
    const serviceQuery = parts.join(' ');
    return showServiceSearchResults(ctx, 'US', serviceQuery);
}

/**
 * Intercepts free-text replies when a user is in an active search prompt
 * Returns true if handled, false otherwise.
 */
async function handlePendingSearchText(ctx) {
    const uid = String(ctx.from?.id || '');
    const pending = pendingSearches.get(uid);
    if (!pending) return false;

    if (Date.now() > pending.expiresAt) {
        pendingSearches.delete(uid);
        return false;
    }

    const text = String(ctx.message?.text || '').trim();
    if (!text || text.startsWith('/')) {
        pendingSearches.delete(uid);
        return false;
    }

    pendingSearches.delete(uid);
    if (pending.mode === 'country') {
        await showCountrySearchResults(ctx, text);
        return true;
    }
    if (pending.mode === 'service' && pending.countryCode) {
        await showServiceSearchResults(ctx, pending.countryCode, text);
        return true;
    }
    return false;
}

module.exports = {
    handleBuyMenu,
    handleBuyCommand,
    handleCountrySelected,
    handleServiceSelected,
    handleConfirmPurchase,
    handleCheckOtp,
    handleCancelNumber,
    handleAllCountries,
    handleSearchCountryPrompt,
    handleSearchServicePrompt,
    handlePendingSearchText,
    getServiceName,
    activeOrders
};
