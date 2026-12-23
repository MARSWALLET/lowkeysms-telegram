const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const config = require('../config');
const { formatMoney, escapeHtml } = require('../utils/formatters');
const { getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');
const { identifyUser } = require('../socket/socketClient');

// Short cache for USA Server 1 / Cheap services
let cheapServicesCache = { items: [], cachedAt: 0 };

async function fetchCheapServicesList(token) {
    if (cheapServicesCache.items.length > 0 && Date.now() - cheapServicesCache.cachedAt < 5 * 60 * 1000) {
        return cheapServicesCache.items;
    }
    const res = await apiClient.getCheapServices(token, 'US');
    const raw = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.services) ? res.services : (Array.isArray(res) ? res : []));
    const items = raw.map((s) => ({
        id: String(s.code || s.service || s.id || s.ID || s.name),
        name: String(s.name || s.serviceName || s.code || 'Service'),
        price: Number(s.price ?? s.cost ?? 0),
        priceFormatted: s.priceFormatted || null,
        currency: s.currency || null
    }));
    if (items.length > 0) {
        cheapServicesCache = { items, cachedAt: Date.now() };
    }
    return items;
}

/**
 * Show User's Active / Purchased eSIMs
 */
async function handleMyEsims(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account to view your eSIMs.', getUnlinkedKeyboard());
    }

    identifyUser(session.user.id || session.user._id);

    try {
        const res = await apiClient.getMyEsims(session.token);
        const esims = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);

        if (esims.length === 0) {
            const text =
                `🌐 <b>My Travel eSIMs</b>\n\n` +
                `You don't have any active eSIM data plans yet.\n\n` +
                `Browse 150+ country travel eSIMs in Naira or USD on your dashboard:`;
            const kb = Markup.inlineKeyboard([
                [Markup.button.url('🌍 Browse eSIM Plans', `${config.FRONTEND_URL}/dashboard/esim`)],
                [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
            ]);
            return ctx.callbackQuery
                ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
                : ctx.reply(text, { parse_mode: 'HTML', ...kb });
        }

        const blocks = esims.slice(0, 6).map((e, i) => {
            const name = escapeHtml(e.planName || e.region || 'Global eSIM');
            const dataAmt = escapeHtml(e.dataAmount || '');
            const status = escapeHtml(e.status || 'active');
            const iccid = escapeHtml(e.iccid || 'Pending');
            const code = e.activationCode && e.activationCode !== 'N/A' ? escapeHtml(e.activationCode) : '';
            const exp = e.expiresAt ? new Date(e.expiresAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A';
            return (
                `<b>${i + 1}. ${name}</b> ${dataAmt ? `(${dataAmt})` : ''}\n` +
                `• Status: <b>${status}</b> | Expires: ${exp}\n` +
                `• ICCID: <code>${iccid}</code>` +
                (code ? `\n• Activation: <code>${code}</code>` : '')
            );
        });

        const text = `🌐 <b>My Travel eSIMs</b> (${esims.length})\n\n${blocks.join('\n\n')}`;
        const kb = Markup.inlineKeyboard([
            [Markup.button.url('📱 Manage / QR Code on Web', `${config.FRONTEND_URL}/dashboard/esim`)],
            [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
        ]);

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
            : ctx.reply(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        return ctx.reply(`❌ <b>Could not load eSIMs:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
}

/**
 * Show Active Promo Offers & USA Server 1 (Cheap Numbers) Hub
 */
async function handleOffersAndCheapMenu(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }

    identifyUser(session.user.id || session.user._id);
    const userCurrency = (session.user?.currency || 'NGN').toUpperCase();

    try {
        let offers = [];
        try {
            const offersRes = await apiClient.getFeaturedOffers(session.token);
            offers = Array.isArray(offersRes?.data) ? offersRes.data : (Array.isArray(offersRes?.offers) ? offersRes.offers : []);
        } catch {
            offers = [];
        }

        const buttons = [];
        let offersText = '';

        if (offers.length > 0) {
            offersText = `🔥 <b>Active Promo Offers:</b>\n`;
            offers.slice(0, 5).forEach((offer) => {
                const title = escapeHtml(offer.title || offer.serviceName || 'Special Offer');
                const priceNum = userCurrency === 'NGN'
                    ? Number(offer.offerPriceNGN ?? offer.priceNGN ?? offer.price ?? 0)
                    : Number(offer.offerPriceUSD ?? offer.priceUSD ?? offer.price ?? 0);
                const priceStr = priceNum > 0 ? formatMoney(priceNum, userCurrency) : '';
                offersText += `• <b>${title}</b> ${priceStr ? `— <code>${priceStr}</code>` : ''}\n`;
                buttons.push([
                    Markup.button.callback(
                        `⚡ Buy Offer: ${String(offer.title || offer.serviceName || 'Offer').slice(0, 26)}${priceStr ? ` (${priceStr})` : ''}`,
                        `buy_offer_${offer._id || offer.id}`
                    )
                ]);
            });
            offersText += '\n';
        } else {
            offersText = `<i>No flash promo offers right now — check USA Server 1 below for lowest-cost US numbers!</i>\n\n`;
        }

        buttons.push([
            Markup.button.callback('🇺🇸 Browse USA Server 1 (Cheap)', 'cheap_us_page_0'),
            Markup.button.callback('📱 All 150+ Countries', 'action_buy_menu')
        ]);
        buttons.push([Markup.button.callback('🏠 Main Menu', 'action_main_menu')]);

        const text =
            `🔥 <b>Offers &amp; USA Server 1 (Cheap Numbers)</b>\n\n` +
            offersText +
            `🇺🇸 <b>USA Server 1</b> gives you discounted US (+1) numbers with automatic 100% refund if no SMS arrives.`;

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) })
            : ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        return ctx.reply(`❌ <b>Could not load offers:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
}

/**
 * Purchase a Featured Promo Offer
 */
async function handleOfferBuy(ctx) {
    await ctx.answerCbQuery('Purchasing offer...');
    const offerId = ctx.match[1];
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Session expired. Please /start again.', getUnlinkedKeyboard());
    }

    try {
        const res = await apiClient.purchaseOffer(session.token, offerId);
        const order = res?.data || res?.order || res;
        const phone = escapeHtml(order?.phoneNumber || order?.phone || 'Reserved');
        const service = escapeHtml(order?.serviceName || order?.title || 'Promo Offer');
        const orderId = order?._id || order?.id;

        const text =
            `🎉 <b>Offer Number Purchased!</b>\n\n` +
            `📱 <b>Number:</b> <code>${phone}</code> <i>(Tap to copy)</i>\n` +
            `🔥 <b>Offer:</b> ${service}\n` +
            `⏳ <b>Status:</b> Waiting for SMS code...\n\n` +
            `<i>Your OTP will appear automatically once it arrives, or tap Check SMS below.</i>`;

        const kb = Markup.inlineKeyboard([
            ...(orderId ? [[Markup.button.callback('🔄 Check SMS', `check_otp_${orderId}`)]] : []),
            [Markup.button.url('📱 Open in Web Dashboard', `${config.FRONTEND_URL}/dashboard/numbers`)],
            [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
        ]);

        return ctx.editMessageText(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message || 'Could not purchase offer.';
        return ctx.editMessageText(
            `❌ <b>Offer Purchase Failed:</b>\n${escapeHtml(msg)}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🔙 Back to Offers', 'action_offers_menu')],
                    [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                ])
            }
        );
    }
}

/**
 * Browse Paginated USA Server 1 (Cheap Numbers)
 */
async function handleCheapUsServices(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const page = ctx.match && ctx.match[1] ? parseInt(ctx.match[1], 10) : 0;
    const pageSize = 8;
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }

    const userCurrency = (session.user?.currency || 'NGN').toUpperCase();

    try {
        const services = await fetchCheapServicesList(session.token);
        if (services.length === 0) {
            return ctx.editMessageText(
                `🇺🇸 <b>USA Server 1 (Cheap Numbers)</b>\n\nNo services currently in stock on USA Server 1. Try our main 150+ country catalog:`,
                {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('📱 Browse All Countries', 'action_buy_menu')],
                        [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                    ])
                }
            );
        }

        const totalPages = Math.max(1, Math.ceil(services.length / pageSize));
        const curPage = Math.min(Math.max(0, page), totalPages - 1);
        const slice = services.slice(curPage * pageSize, (curPage + 1) * pageSize);

        const buttons = [];
        for (let i = 0; i < slice.length; i += 2) {
            const row = [];
            for (const item of [slice[i], slice[i + 1]].filter(Boolean)) {
                const pStr = item.priceFormatted || (item.price > 0 ? formatMoney(item.price, item.currency || userCurrency) : '');
                const label = `${item.name.slice(0, 18)}${pStr ? ` (${pStr})` : ''}`;
                row.push(Markup.button.callback(label, `cheap_buy_${item.id}`));
            }
            buttons.push(row);
        }

        const navRow = [];
        if (curPage > 0) navRow.push(Markup.button.callback('◀️ Prev', `cheap_us_page_${curPage - 1}`));
        navRow.push(Markup.button.callback(`📄 ${curPage + 1}/${totalPages}`, 'noop'));
        if (curPage < totalPages - 1) navRow.push(Markup.button.callback('Next ▶️', `cheap_us_page_${curPage + 1}`));
        buttons.push(navRow);

        buttons.push([
            Markup.button.callback('🔥 Back to Offers', 'action_offers_menu'),
            Markup.button.callback('🏠 Main Menu', 'action_main_menu')
        ]);

        const text =
            `🇺🇸 <b>USA Server 1 (Cheap Numbers)</b>\n` +
            `Page ${curPage + 1} of ${totalPages} — tap any service to purchase instantly:`;

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) })
            : ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        return ctx.reply(`❌ <b>Could not load USA Server 1:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
}

/**
 * Purchase a USA Server 1 Cheap Number
 */
async function handleCheapBuy(ctx) {
    await ctx.answerCbQuery('Reserving USA Server 1 number...');
    const serviceCode = ctx.match[1];
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Session expired. Please /start again.', getUnlinkedKeyboard());
    }

    const matched = cheapServicesCache.items.find((s) => s.id === serviceCode);
    const serviceName = matched?.name || serviceCode;

    try {
        const res = await apiClient.purchaseCheapNumber(session.token, {
            country: 'US',
            service: serviceCode,
            serviceName
        });

        const order = res?.data || res;
        const orderId = order?.id || order?._id;
        const phone = escapeHtml(order?.phoneNumber || order?.phone || 'Reserved');

        const text =
            `🎉 <b>USA Server 1 Number Purchased!</b>\n\n` +
            `📱 <b>Number:</b> <code>${phone}</code> <i>(Tap to copy)</i>\n` +
            `🏢 <b>Service:</b> ${escapeHtml(serviceName)} (🇺🇸 US)\n` +
            `⏳ <b>Status:</b> Waiting for SMS...\n\n` +
            `<i>Tap Check SMS below or wait for your live OTP alert.</i>`;

        const kb = Markup.inlineKeyboard([
            [
                Markup.button.callback('🔄 Check SMS', `cheap_check_${orderId}`),
                Markup.button.callback('❌ Cancel & Refund', `cheap_cancel_${orderId}`)
            ],
            [
                Markup.button.callback('🔁 Buy Again', `cheap_buy_${serviceCode}`),
                Markup.button.callback('🇺🇸 USA Server 1', 'cheap_us_page_0')
            ]
        ]);

        return ctx.editMessageText(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message || 'Purchase failed';
        return ctx.editMessageText(
            `❌ <b>USA Server 1 Purchase Failed:</b>\n${escapeHtml(msg)}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🇺🇸 Back to USA Server 1', 'cheap_us_page_0')],
                    [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                ])
            }
        );
    }
}

async function handleCheapCheck(ctx) {
    const orderId = ctx.match[1];
    const session = await apiClient.getUserSession(ctx.from.id);
    if (!session) return ctx.answerCbQuery('Session expired.');
    await ctx.answerCbQuery('Checking SMS...');

    try {
        const res = await apiClient.checkCheapStatus(session.token, orderId);
        const order = res?.data || res;
        const code = order?.otp || order?.code || (Array.isArray(order?.otps) && order.otps.length ? order.otps[order.otps.length - 1]?.code : null);
        if (code) {
            const fullSms = escapeHtml(order?.fullSms || order?.sms || '');
            await ctx.reply(
                `✅ <b>USA Server 1 SMS Received!</b>\n\n` +
                `🔑 <b>OTP Code:</b> <code>${escapeHtml(code)}</code> <i>(Tap to copy)</i>` +
                (fullSms ? `\n📩 <code>${fullSms}</code>` : ''),
                { parse_mode: 'HTML' }
            );
        } else {
            await ctx.answerCbQuery('⏳ No SMS received yet. Still waiting...', { show_alert: true });
        }
    } catch (error) {
        await ctx.answerCbQuery('Error: ' + (error.response?.data?.message || error.message), { show_alert: true });
    }
}

async function handleCheapCancel(ctx) {
    const orderId = ctx.match[1];
    const session = await apiClient.getUserSession(ctx.from.id);
    if (!session) return ctx.answerCbQuery('Session expired.');
    await ctx.answerCbQuery('Cancelling...');

    try {
        const res = await apiClient.cancelCheapOrder(session.token, orderId);
        await ctx.editMessageText(
            `❌ <b>Order Cancelled</b>\n\n${escapeHtml(res?.message || 'Funds have been refunded to your wallet.')}`,
            {
                parse_mode: 'HTML',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🇺🇸 Back to USA Server 1', 'cheap_us_page_0')],
                    [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                ])
            }
        );
    } catch (error) {
        await ctx.reply(`❌ <b>Could not cancel:</b> ${escapeHtml(error.response?.data?.message || error.message)}`, { parse_mode: 'HTML' });
    }
}

module.exports = {
    handleMyEsims,
    handleOffersAndCheapMenu,
    handleOfferBuy,
    handleCheapUsServices,
    handleCheapBuy,
    handleCheapCheck,
    handleCheapCancel
};
