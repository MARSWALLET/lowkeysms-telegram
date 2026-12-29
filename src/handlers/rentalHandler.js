const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const { formatMoney, getCountryFlag, getRemainingTime, escapeHtml } = require('../utils/formatters');
const { getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');
const { identifyUser } = require('../socket/socketClient');

// Supported rental countries matching web frontend
const RENTAL_COUNTRIES = [
    { code: 'US', name: 'United States', flag: '🇺🇸' },
    { code: 'CA', name: 'Canada', flag: '🇨🇦' },
    { code: 'GB', name: 'United Kingdom', flag: '🇬🇧' },
    { code: 'AU', name: 'Australia', flag: '🇦🇺' },
    { code: 'DE', name: 'Germany', flag: '🇩🇪' },
    { code: 'FR', name: 'France', flag: '🇫🇷' },
    { code: 'NL', name: 'Netherlands', flag: '🇳🇱' },
    { code: 'SE', name: 'Sweden', flag: '🇸🇪' }
];

// In-memory cache for available rental numbers
// Key: `${countryCode}_${phoneClean}` -> { phoneNumber, region, pricing, countryCode }
const availableNumbersCache = new Map();
const countryRentalListCache = new Map(); // countryCode -> { numbers: [], timestamp: number }

/**
 * Helper to sanitize phone for callback data (must stay < 64 bytes)
 */
function cleanPhoneKey(phone) {
    return String(phone).replace(/[^0-9A-Za-z]/g, '');
}

/**
 * Fetch and cache available rental numbers for a country
 */
async function fetchCountryRentalOptions(token, countryCode, currency) {
    const cached = countryRentalListCache.get(countryCode);
    if (cached && (Date.now() - cached.timestamp < 1000 * 60 * 5)) {
        return cached.numbers;
    }

    try {
        const response = await apiClient.getRentalOptions(token, countryCode, currency);
        let list = [];
        if (Array.isArray(response)) {
            list = response;
        } else if (response && Array.isArray(response.data)) {
            list = response.data;
        }

        list.forEach(num => {
            const phone = num.phoneNumber;
            const key = `${countryCode}_${cleanPhoneKey(phone)}`;
            availableNumbersCache.set(key, {
                phoneNumber: phone,
                region: num.region || 'Standard Area',
                pricing: num.pricing || { 30: 1.5 },
                countryCode
            });
        });

        countryRentalListCache.set(countryCode, {
            numbers: list,
            timestamp: Date.now()
        });

        return list;
    } catch (error) {
        console.error(`Error fetching rental options for ${countryCode}:`, error.message);
        return [];
    }
}

/**
 * Entry: Rentals Main Menu
 */
async function handleRentalsMenu(ctx) {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply(
            '⚠️ *You must link your LowkeySMS account to use Long-Term Rentals.*',
            {
                parse_mode: 'Markdown',
                ...getUnlinkedKeyboard()
            }
        );
    }

    identifyUser(session.user.id);

    const text =
        `⏳ *LowkeySMS Dedicated Number Rentals*\n\n` +
        `Rent private, dedicated phone numbers for *30 Days* with auto-renewal.\n\n` +
        `• 📱 *Real Dedicated Lines:* Receive unlimited verification SMS & OTPs.\n` +
        `• 🏢 *Multi-Service Support:* Use the same number for WhatsApp, Telegram, Google, OpenAI, etc.\n` +
        `• 🔁 *Auto-Renew & Extend:* Keep your numbers active for as long as you need.\n` +
        `• ⚡ *Real-Time Notifications:* Instant push delivery of all incoming messages.\n\n` +
        `What would you like to do?`;

    const keyboard = Markup.inlineKeyboard([
        [Markup.button.callback('🛒 Browse & Rent a Number', 'action_rent_choose_country')],
        [
            Markup.button.callback('📋 My Numbers', 'action_my_rentals'),
            Markup.button.callback('🪙 Telecom Credits', 'action_credits_menu')
        ],
        [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
    ]);

    if (ctx.callbackQuery) {
        await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
    } else {
        await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
    }
}

/**
 * Step 1: Choose Country for Rental
 */
async function handleRentCountrySelection(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();

    const buttons = [];
    for (let i = 0; i < RENTAL_COUNTRIES.length; i += 3) {
        const c1 = RENTAL_COUNTRIES[i];
        const row = [Markup.button.callback(`${c1.flag} ${c1.name}`, `rent_country_${c1.code}`)];
        if (RENTAL_COUNTRIES[i + 1]) {
            const c2 = RENTAL_COUNTRIES[i + 1];
            row.push(Markup.button.callback(`${c2.flag} ${c2.name}`, `rent_country_${c2.code}`));
        }
        if (RENTAL_COUNTRIES[i + 2]) {
            const c3 = RENTAL_COUNTRIES[i + 2];
            row.push(Markup.button.callback(`${c3.flag} ${c3.name}`, `rent_country_${c3.code}`));
        }
        buttons.push(row);
    }

    buttons.push([
        Markup.button.callback('🔙 Back', 'action_rentals_menu'),
        Markup.button.callback('🏠 Main Menu', 'action_main_menu')
    ]);

    const text =
        `🌍 *Step 1: Choose Country for Rental*\n\n` +
        `Select which country you want a dedicated line from:`;

    if (ctx.callbackQuery) {
        await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
    } else {
        await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(buttons) });
    }
}

/**
 * Step 2: Browse Available Numbers for that Country (Paginated)
 */
async function handleRentCountrySelected(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const countryCode = ctx.match[1];
    const page = ctx.match[2] !== undefined ? parseInt(ctx.match[2]) : 0;
    const pageSize = 6;
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    const flag = getCountryFlag(countryCode);
    const countryObj = RENTAL_COUNTRIES.find(c => c.code === countryCode) || { name: countryCode };

    if (ctx.callbackQuery && page === 0) {
        await ctx.editMessageText(`⏳ *Searching available lines in ${flag} ${countryObj.name}...*`, { parse_mode: 'Markdown' });
    }

    try {
        const userCurrency = session.user?.currency || 'USD';
        const numbers = await fetchCountryRentalOptions(session.token, countryCode, userCurrency);

        if (numbers.length === 0) {
            return ctx.editMessageText(
                `❌ *No available numbers in stock for ${flag} ${countryObj.name} right now.*\n\nPlease check another country or try again shortly.`,
                {
                    parse_mode: 'Markdown',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🔙 Choose Another Country', 'action_rent_choose_country')],
                        [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                    ])
                }
            );
        }

        const totalPages = Math.max(1, Math.ceil(numbers.length / pageSize));
        const currentPage = Math.min(Math.max(0, page), totalPages - 1);
        const startIdx = currentPage * pageSize;
        const pageItems = numbers.slice(startIdx, startIdx + pageSize);

        // 2 buttons per row for sleek, compact layout
        const buttons = [];
        for (let i = 0; i < pageItems.length; i += 2) {
            const n1 = pageItems[i];
            const clean1 = cleanPhoneKey(n1.phoneNumber);
            const row = [Markup.button.callback(`📱 ${n1.phoneNumber}`, `rent_pick_${countryCode}_${clean1}`)];

            if (pageItems[i + 1]) {
                const n2 = pageItems[i + 1];
                const clean2 = cleanPhoneKey(n2.phoneNumber);
                row.push(Markup.button.callback(`📱 ${n2.phoneNumber}`, `rent_pick_${countryCode}_${clean2}`));
            }
            buttons.push(row);
        }

        // Navigation Row
        const navRow = [];
        if (currentPage > 0) {
            navRow.push(Markup.button.callback('◀️ Prev', `rent_page_${countryCode}_${currentPage - 1}`));
        }
        navRow.push(Markup.button.callback(`📄 ${currentPage + 1}/${totalPages}`, 'noop'));
        if (currentPage < totalPages - 1) {
            navRow.push(Markup.button.callback('Next ▶️', `rent_page_${countryCode}_${currentPage + 1}`));
        }
        buttons.push(navRow);

        buttons.push([
            Markup.button.callback('🔙 Country', 'action_rent_choose_country'),
            Markup.button.callback('🏠 Menu', 'action_rentals_menu')
        ]);

        const samplePrice = pageItems[0]?.pricing?.[30] || pageItems[0]?.pricing?.['30'] || 1.5;
        const formattedPrice = formatMoney(samplePrice, userCurrency);

        let numbersListText = pageItems.map((num, i) => {
            const idx = startIdx + i + 1;
            const region = num.region ? ` — _${num.region}_` : '';
            return `*${idx}.* \`${num.phoneNumber}\`${region}`;
        }).join('\n');

        const text =
            `${flag} *Available Numbers in ${countryObj.name}* (Page ${currentPage + 1} of ${totalPages})\n` +
            `💰 *Rate:* *${formattedPrice} / 30 Days (Dedicated Line)*\n\n` +
            numbersListText + '\n\n' +
            `👇 *Tap a phone number below to rent:*`;

        await ctx.editMessageText(text, {
            parse_mode: 'Markdown',
            ...Markup.inlineKeyboard(buttons)
        });
    } catch (error) {
        console.error('Error in handleRentCountrySelected:', error);
        await ctx.editMessageText(
            `❌ *Could not load available numbers:*\n${error.response?.data?.message || error.message}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back', 'action_rent_choose_country')]])
            }
        );
    }
}

/**
 * Step 3: Show Number Detail & Order Confirmation Card
 */
async function handleRentNumberSelected(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const countryCode = ctx.match[1];
    const phoneClean = ctx.match[2];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    const cacheKey = `${countryCode}_${phoneClean}`;
    let item = availableNumbersCache.get(cacheKey);

    // If cache missed, refetch options
    if (!item) {
        const userCurrency = session.user?.currency || 'USD';
        await fetchCountryRentalOptions(session.token, countryCode, userCurrency);
        item = availableNumbersCache.get(cacheKey);
    }

    if (!item) {
        return ctx.reply('❌ Number no longer available. Please select another.', {
            ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Browse Numbers', `rent_country_${countryCode}`)]])
        });
    }

    const flag = getCountryFlag(countryCode);
    const countryObj = RENTAL_COUNTRIES.find(c => c.code === countryCode) || { name: countryCode };
    const userCurrency = session.user?.currency || 'USD';
    const price30 = item.pricing?.[30] || item.pricing?.['30'] || 1.5;
    const formattedPrice = formatMoney(price30, userCurrency);

    // Check user balance
    const balanceField = userCurrency.toLowerCase() === 'ngn' ? 'ngn' : 'usd';
    const currentBalance = session.user?.balances?.[balanceField] || 0;
    const hasEnough = currentBalance >= price30;

    let text =
        `🛒 *Dedicated Number Rental Summary*\n\n` +
        `📱 *Selected Number:* \`${item.phoneNumber}\`\n` +
        `📍 *Region / Area:* \`${item.region}\`\n` +
        `🌍 *Country:* ${flag} *${countryObj.name}*\n` +
        `⏱ *Duration:* *30 Days Dedicated Line*\n` +
        `💵 *Rental Cost:* *${formattedPrice}*\n` +
        `💰 *Your ${userCurrency} Balance:* \`${formatMoney(currentBalance, userCurrency)}\`\n\n` +
        `✨ *Features Included:*\n` +
        `• Unlimited incoming SMS & OTP verifications\n` +
        `• Works across all platforms simultaneously\n` +
        `• Auto-renewable / Extendable anytime\n` +
        `• Instant Telegram push notifications\n\n`;

    const keyboard = [];

    if (hasEnough) {
        text += `✅ *Ready to activate!* Click confirm below:`;
        keyboard.push([
            Markup.button.callback(
                `⚡ Confirm & Rent (${formattedPrice})`,
                `confirm_rent_${countryCode}_30_${phoneClean}`
            )
        ]);
    } else {
        text += `⚠️ *Insufficient ${userCurrency} Balance!*\nPlease top up your wallet to rent this number.`;
        keyboard.push([
            Markup.button.url('💳 Top up Wallet', `${apiClient.FRONTEND_URL || 'https://lowkeysms.com'}/dashboard/wallet`)
        ]);
    }

    keyboard.push([
        Markup.button.callback('🔙 Pick Another Number', `rent_country_${countryCode}`),
        Markup.button.callback('❌ Cancel', 'action_rentals_menu')
    ]);

    await ctx.editMessageText(text, {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard(keyboard)
    });
}

/**
 * Step 4: Confirm & Purchase Rental
 */
async function handleConfirmRentPurchase(ctx) {
    await ctx.answerCbQuery('Activating your dedicated number...');
    const countryCode = ctx.match[1];
    const days = parseInt(ctx.match[2]) || 30;
    const phoneClean = ctx.match[3];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    const cacheKey = `${countryCode}_${phoneClean}`;
    const item = availableNumbersCache.get(cacheKey);
    const phoneNumber = item ? item.phoneNumber : `+${phoneClean}`;

    await ctx.editMessageText(`⚡ *Activating dedicated line for \`${phoneNumber}\`... Please wait a moment.*`, { parse_mode: 'Markdown' });

    try {
        const result = await apiClient.purchaseRental(session.token, {
            rentalId: phoneNumber,
            days: days,
            country: countryCode,
            serviceId: 'rental'
        });

        if (result.success && result.data) {
            const rental = result.data;
            const phone = rental.phoneNumber || phoneNumber;
            const rentalId = rental.id || rental._id;
            const expiresAt = rental.expiresAt || new Date(Date.now() + days * 24 * 60 * 60 * 1000);
            const flag = getCountryFlag(countryCode);

            const card =
                `🎉 *Dedicated Number Activated Successfully!*\n\n` +
                `📱 *Your Number:* \`${phone}\` (Tap to copy)\n` +
                `🌍 *Country:* ${flag} \`${countryCode}\`\n` +
                `⏱ *Duration:* ${days} Days\n` +
                `📅 *Active Until:* \`${new Date(expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}\`\n\n` +
                `✨ *How it works:*\n` +
                `Give this number to any service (WhatsApp, Telegram, Google, etc.). Every incoming SMS will be delivered directly to you in Telegram automatically in real-time.`;

            await ctx.editMessageText(card, {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('📩 View Messages', `rent_view_msgs_${rentalId}`)],
                    [
                        Markup.button.callback('🔁 Auto-Renew: OFF', `rent_toggle_autorenew_${rentalId}`),
                        Markup.button.callback('📋 My Numbers', 'action_my_rentals')
                    ],
                    [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                ])
            });
        } else {
            throw new Error(result.message || 'Rental purchase failed');
        }
    } catch (error) {
        console.error('Rent purchase error:', error);
        await ctx.editMessageText(
            `❌ *Rental Activation Failed:*\n${error.response?.data?.message || error.message}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔄 Choose Another Number', `rent_country_${countryCode}`)],
                    [Markup.button.callback('🔙 Rentals Menu', 'action_rentals_menu')]
                ])
            }
        );
    }
}

/**
 * View Active Numbers Tab (My Numbers)
 */
async function handleMyRentals(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your account to view rentals.', getUnlinkedKeyboard());
    }

    try {
        const res = await apiClient.getMyNumbers(session.token);
        const allNumbers = res.data || res.numbers || (Array.isArray(res) ? res : []);
        const rentals = allNumbers.filter(n => n.type === 'rental' && (n.status === 'active' || n.status === 'waiting'));

        if (rentals.length === 0) {
            const emptyText =
                `📋 *My Dedicated Numbers*\n\n` +
                `You don't have any active long-term rental numbers right now.\n\n` +
                `Browse available numbers from 🇺🇸 US, 🇨🇦 CA, 🇬🇧 UK, 🇩🇪 DE and more!`;

            const emptyKeyboard = Markup.inlineKeyboard([
                [Markup.button.callback('🛒 Browse & Rent a Number', 'action_rent_choose_country')],
                [Markup.button.callback('🔙 Rentals Menu', 'action_rentals_menu')]
            ]);

            if (ctx.callbackQuery) {
                return ctx.editMessageText(emptyText, { parse_mode: 'Markdown', ...emptyKeyboard });
            } else {
                return ctx.reply(emptyText, { parse_mode: 'Markdown', ...emptyKeyboard });
            }
        }

        let text = `📋 *Your Active Dedicated Numbers (${rentals.length}):*\n\n`;
        const keyboard = [];

        rentals.forEach((r, idx) => {
            const flag = getCountryFlag(r.countryCode || 'US');
            const phone = r.phoneNumber || 'Number';
            const remaining = getRemainingTime(r.expiresAt);
            const msgCount = (r.otps || []).length;
            const autoRenewStatus = r.autoRenew ? 'ON 🟢' : 'OFF ⚪';
            const rentalId = r._id || r.id;

            text +=
                `*${idx + 1}.* ${flag} \`${phone}\`\n` +
                `   ⏳ *Expires in:* \`${remaining}\`\n` +
                `   🔁 *Auto-Renew:* ${autoRenewStatus}\n` +
                `   📩 *Messages:* *${msgCount} received*\n\n`;

            keyboard.push([
                Markup.button.callback(`📩 Messages (${msgCount})`, `rent_view_msgs_${rentalId}`),
                Markup.button.callback(`🔁 ${r.autoRenew ? 'Renew: ON' : 'Renew: OFF'}`, `rent_toggle_autorenew_${rentalId}`),
                Markup.button.callback(`➕ Extend`, `rent_extend_prompt_${rentalId}`)
            ]);
        });

        keyboard.push([
            Markup.button.callback('🛒 Rent Another', 'action_rent_choose_country'),
            Markup.button.callback('🏠 Rentals Menu', 'action_rentals_menu')
        ]);

        if (ctx.callbackQuery) {
            await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(keyboard) });
        } else {
            await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(keyboard) });
        }
    } catch (error) {
        console.error('Error fetching rentals:', error);
        await ctx.reply(`❌ *Could not load rentals:* ${error.response?.data?.message || error.message}`, { parse_mode: 'Markdown' });
    }
}

/**
 * View Inbound Messages for a specific rental
 */
async function handleViewRentalMessages(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const rentalId = ctx.match[1];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    try {
        const res = await apiClient.getNumberDetail(session.token, rentalId);
        const number = res.data || res.number || res;
        const messages = number.otps || [];
        const phone = number.phoneNumber || 'Rental Number';
        const flag = getCountryFlag(number.countryCode || 'US');

        if (messages.length === 0) {
            return ctx.editMessageText(
                `📩 <b>Inbox for</b> ${flag} <code>${escapeHtml(phone)}</code>\n\n` +
                `<i>No inbound SMS messages received yet.</i>\n\n` +
                `When an SMS or verification code is sent to this number, it will be delivered here automatically in real-time.`,
                {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('🔄 Refresh Inbox', `rent_view_msgs_${rentalId}`)],
                        [Markup.button.callback('🔙 Back to My Numbers', 'action_my_rentals')]
                    ])
                }
            );
        }

        let msgText = `📩 <b>Inbox for</b> ${flag} <code>${escapeHtml(phone)}</code> (${messages.length} message${messages.length === 1 ? '' : 's'}):\n\n`;

        messages.slice(-10).reverse().forEach((msg, idx) => {
            const code = msg.code ? `🔑 <b>Code:</b> <code>${escapeHtml(msg.code)}</code>\n` : '';
            const sender = msg.sender ? `👤 <b>From:</b> <code>${escapeHtml(msg.sender)}</code>\n` : '';
            const receivedAt = msg.receivedAt ? `🕒 <code>${escapeHtml(new Date(msg.receivedAt).toLocaleTimeString())}</code>\n` : '';
            const text = escapeHtml(msg.message || msg.fullSms || msg.text || '');

            msgText +=
                `<b>Message ${idx + 1}:</b>\n` +
                sender +
                code +
                receivedAt +
                `💬 <code>${text}</code>\n\n` +
                `──────────────────\n\n`;
        });

        await ctx.editMessageText(msgText, {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('🔄 Refresh Inbox', `rent_view_msgs_${rentalId}`)],
                [Markup.button.callback('🔙 Back to My Numbers', 'action_my_rentals')]
            ])
        });
    } catch (error) {
        console.error('Error loading rental messages:', error);
        await ctx.reply(`❌ *Could not load messages:* ${error.response?.data?.message || error.message}`);
    }
}

/**
 * Toggle Auto-Renew for a rental
 */
async function handleToggleAutoRenew(ctx) {
    await ctx.answerCbQuery('Updating auto-renew...');
    const rentalId = ctx.match[1];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    try {
        const res = await apiClient.toggleRentalAutoRenew(session.token, rentalId);
        const status = res.autoRenew ? 'ENABLED 🟢' : 'DISABLED ⚪';
        await ctx.answerCbQuery(`Auto-Renew is now ${status}`, { show_alert: true });
        // Refresh My Numbers list
        await handleMyRentals(ctx);
    } catch (error) {
        await ctx.answerCbQuery(`Error: ${error.response?.data?.message || error.message}`, { show_alert: true });
    }
}

/**
 * Prompt to extend rental
 */
async function handleExtendPrompt(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const rentalId = ctx.match[1];
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    try {
        const res = await apiClient.getNumberDetail(session.token, rentalId);
        const number = res.data || res.number || res;
        const phone = number.phoneNumber || 'Number';
        const userCurrency = session.user?.currency || 'USD';

        const text =
            `➕ *Extend Rental Duration*\n\n` +
            `📱 *Phone Number:* \`${phone}\`\n` +
            `⏳ *Current Expiry:* \`${new Date(number.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}\`\n\n` +
            `Select how long you want to extend your line:`;

        const keyboard = Markup.inlineKeyboard([
            [Markup.button.callback('➕ Extend 30 Days', `confirm_extend_${rentalId}_30`)],
            [Markup.button.callback('🔙 Back to My Numbers', 'action_my_rentals')]
        ]);

        await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
    } catch (error) {
        await ctx.reply(`❌ *Could not load number details:* ${error.response?.data?.message || error.message}`);
    }
}

/**
 * Confirm and execute extension
 */
async function handleConfirmExtend(ctx) {
    await ctx.answerCbQuery('Extending rental...');
    const rentalId = ctx.match[1];
    const days = parseInt(ctx.match[2]) || 30;
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    try {
        const result = await apiClient.extendRental(session.token, { rentalId, days });
        if (result.success) {
            const newExpiry = result.expiresAt ? new Date(result.expiresAt).toLocaleDateString() : `${days} days added`;
            await ctx.editMessageText(
                `🎉 *Rental Extended Successfully!*\n\n` +
                `Added *${days} Days* to your dedicated line.\n` +
                `New Expiration Date: \`${newExpiry}\``,
                {
                    parse_mode: 'Markdown',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('📋 My Numbers', 'action_my_rentals')],
                        [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                    ])
                }
            );
        } else {
            throw new Error(result.message || 'Extension failed');
        }
    } catch (error) {
        await ctx.editMessageText(
            `❌ *Could not extend rental:*\n${error.response?.data?.message || error.message}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back', 'action_my_rentals')]])
            }
        );
    }
}

module.exports = {
    handleRentalsMenu,
    handleRentCountrySelection,
    handleRentCountrySelected,
    handleRentNumberSelected,
    handleConfirmRentPurchase,
    handleMyRentals,
    handleViewRentalMessages,
    handleToggleAutoRenew,
    handleExtendPrompt,
    handleConfirmExtend
};
