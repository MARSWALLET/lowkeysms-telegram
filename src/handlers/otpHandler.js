const { onEvent } = require('../socket/socketClient');
const { activeOrders } = require('./buyHandler');
const { getTelegramIdByUserId, clearSession } = require('../api/client');
const { escapeHtml, formatMoney } = require('../utils/formatters');
const { Markup } = require('telegraf');

// Track last known balances per user so we only notify on credits (deposits / auto-refunds), never purchase debits
const lastKnownBalances = new Map();
// Short-lived deduplication map so identical SMS events (e.g. otp_received + chat_message_received) never double-notify
const recentSmsNotifications = new Map();

function isDuplicateSms(key) {
    const now = Date.now();
    for (const [k, ts] of recentSmsNotifications.entries()) {
        if (now - ts > 15000) recentSmsNotifications.delete(k);
    }
    if (recentSmsNotifications.has(key)) return true;
    recentSmsNotifications.set(key, now);
    return false;
}

/**
 * Register real-time Socket.io event listeners on the Telegram Bot
 */
function setupRealtimeListeners(bot) {
    console.log('[Socket.io] Registering real-time event listeners on Telegram Bot...');

    // ── 1. Inbound OTP Event (One-time Numbers & Rental OTPs) ────────────────
    onEvent('otp_received', async (data) => {
        try {
            console.log('[Real-time Event] OTP Received via Socket.io:', data);
            const numberId = String(data.numberId || '');
            const rawText = String(data.message || data.fullSms || data.text || '').trim();
            let rawCode = String(data.otp || data.code || '').trim();
            if ((!rawCode || /^(message|new message|received)$/i.test(rawCode)) && rawText) {
                const match = rawText.match(/\b\d{4,8}\b/);
                if (match) rawCode = match[0];
            }

            const dedupKey = `${numberId}:${rawCode}:${rawText.slice(0, 80)}`;
            if (isDuplicateSms(dedupKey)) return;

            const code = escapeHtml(rawCode || 'Received');
            const fullText = escapeHtml(rawText);
            const phone = escapeHtml(data.phoneNumber || data.phone || 'Your Number');
            const sender = escapeHtml(data.sender || data.serviceName || 'Service');

            // Check if there is an active purchase card in memory
            const activeOrder = activeOrders.get(numberId);

            if (activeOrder && activeOrder.chatId) {
                const { chatId, messageId, phoneNumber, serviceName, countryCode, serviceId } = activeOrder;
                const safePhone = escapeHtml(phoneNumber);
                const safeService = escapeHtml(serviceName);
                const smsBlockEdit = fullText ? `📩 <b>Full SMS:</b>\n<code>${fullText}</code>\n\n` : '\n';
                const smsBlockPush = fullText ? `\n\n📩 <b>Full SMS:</b>\n<code>${fullText}</code>` : '';

                const actionRows = [];
                if (countryCode && serviceId) {
                    actionRows.push([
                        Markup.button.callback(`🔁 Buy ${serviceName} Again`, `buy_srv_${countryCode}_${serviceId}`),
                        Markup.button.callback('📱 Buy Another', 'action_buy_menu')
                    ]);
                } else {
                    actionRows.push([Markup.button.callback('📱 Buy Another Number', 'action_buy_menu')]);
                }
                actionRows.push([
                    Markup.button.callback('🎁 Refer & Earn 5%', 'action_refer_share'),
                    Markup.button.callback('🏠 Main Menu', 'action_main_menu')
                ]);

                // 1. Edit the original purchase card to show completed status (HTML-safe so no special char ever crashes it)
                try {
                    await bot.telegram.editMessageText(
                        chatId,
                        messageId,
                        null,
                        `✅ <b>SMS Received for ${safeService}!</b>\n\n` +
                        `📱 <b>Phone Number:</b> <code>${safePhone}</code>\n` +
                        `🏢 <b>Service:</b> ${safeService}\n` +
                        `🔑 <b>OTP Code:</b> <code>${code}</code> <i>(Tap to copy)</i>\n` +
                        smsBlockEdit +
                        `✨ <b>Status:</b> Completed`,
                        {
                            parse_mode: 'HTML',
                            ...Markup.inlineKeyboard(actionRows)
                        }
                    );
                } catch (editErr) {
                    console.warn('[Socket OTP] Could not edit original message:', editErr.message);
                }

                // 2. Send instant push notification alert with 1-tap Buy Again
                await bot.telegram.sendMessage(
                    chatId,
                    `🎉 <b>New SMS Verification Code!</b>\n\n` +
                    `🏢 <b>Service:</b> ${safeService}\n` +
                    `📱 <b>Number:</b> <code>${safePhone}</code>\n\n` +
                    `🔑 <b>Code:</b> <code>${code}</code> <i>(Tap to copy)</i>` +
                    smsBlockPush,
                    {
                        parse_mode: 'HTML',
                        ...Markup.inlineKeyboard(actionRows)
                    }
                );

                activeOrders.delete(numberId);
            } else {
                // If not in active one-time orders, check if it belongs to a linked user (e.g. Long-term Rental or Web purchase)
                const userId = data.userId || (data.user && (data.user._id || data.user.id || data.user));
                const targetChatId = userId ? getTelegramIdByUserId(userId) : null;

                if (targetChatId) {
                    const codeLine = rawCode
                        ? `🔑 <b>Code:</b> <code>${code}</code> <i>(Tap to copy)</i>\n`
                        : '';
                    const msgBlock = fullText
                        ? `💬 <b>Full Message:</b>\n<code>${fullText}</code>`
                        : '';
                    await bot.telegram.sendMessage(
                        targetChatId,
                        `📩 <b>Inbound SMS on your Number!</b>\n\n` +
                        `📱 <b>To:</b> <code>${phone}</code>\n` +
                        `👤 <b>From:</b> <b>${sender}</b>\n` +
                        `${codeLine}` +
                        `${msgBlock}`,
                        {
                            parse_mode: 'HTML',
                            ...Markup.inlineKeyboard([
                                [Markup.button.callback('📋 My Rentals', 'action_my_rentals')],
                                [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
                            ])
                        }
                    );
                }
            }
        } catch (error) {
            console.error('[Socket OTP] Error processing real-time OTP notification:', error);
        }
    });

    // ── 2. Inbound Rental Chat Message Event (Telnyx Rental Inbound SMS) ─────
    onEvent('chat_message_received', async (data) => {
        try {
            const msg = data.message || data;
            const rawText = String(msg.text || msg.body || data.text || '').trim();
            const rentalId = String(msg.rentalId || data.rentalId || '');
            const codeMatch = rawText.match(/\b\d{4,8}\b/);
            const rawCode = codeMatch ? codeMatch[0] : '';

            // Skip if otp_received already sent this exact message in the last 15s
            if (isDuplicateSms(`${rentalId}:${rawCode}:${rawText.slice(0, 80)}`)) return;

            const from = escapeHtml(msg.from || msg.remotePhoneNumber || data.from || 'Sender');
            const to = escapeHtml(msg.to || msg.rentalPhoneNumber || data.to || 'Your Rental');
            const text = escapeHtml(rawText);
            const userId = data.userId || msg.userId || (msg.user && (msg.user._id || msg.user.id || msg.user));

            const targetChatId = userId ? getTelegramIdByUserId(userId) : null;
            if (targetChatId) {
                const codeLine = rawCode ? `🔑 <b>Code:</b> <code>${escapeHtml(rawCode)}</code> <i>(Tap to copy)</i>\n` : '';
                await bot.telegram.sendMessage(
                    targetChatId,
                    `📩 <b>Inbound SMS on Rental Number!</b>\n\n` +
                    `📱 <b>To:</b> <code>${to}</code> (Rental)\n` +
                    `👤 <b>From:</b> <code>${from}</code>\n` +
                    `${codeLine}\n` +
                    `💬 <code>${text}</code>`,
                    {
                        parse_mode: 'HTML',
                        ...Markup.inlineKeyboard([
                            [Markup.button.callback('📋 View All Messages', 'action_my_rentals')]
                        ])
                    }
                );
            }
        } catch (error) {
            console.error('[Socket Rental SMS] Error processing inbound rental SMS:', error);
        }
    });

    // ── 3. Live Deposit & Auto-Refund Credit Notifications ───────────────────
    onEvent('balance_updated', async (data) => {
        try {
            const userId = String(data?.userId || data?.user || '');
            if (!userId) return;
            const targetChatId = getTelegramIdByUserId(userId);
            if (!targetChatId) return;

            const balances = data.balances || data;
            const ngn = Number(balances?.ngn ?? NaN);
            const usd = Number(balances?.usd ?? NaN);
            const prev = lastKnownBalances.get(userId);

            // Store latest snapshot
            const nextSnap = {
                ngn: Number.isFinite(ngn) ? ngn : (prev?.ngn ?? 0),
                usd: Number.isFinite(usd) ? usd : (prev?.usd ?? 0)
            };
            lastKnownBalances.set(userId, nextSnap);

            const reason = String(data?.reason || data?.type || '').toLowerCase();
            const isExplicitCredit = /deposit|refund|credit|topup|bonus|reward/.test(reason);
            const ngnDelta = prev ? nextSnap.ngn - prev.ngn : 0;
            const usdDelta = prev ? nextSnap.usd - prev.usd : 0;

            if (!isExplicitCredit && ngnDelta <= 0 && usdDelta <= 0) {
                return; // Skip silent purchase deductions
            }

            const isRefund = /refund|cancel|expire/.test(reason);
            const title = isRefund ? '♻️ <b>Automatic Refund Credited!</b>' : '💰 <b>Wallet Credited!</b>';
            const deltaLine = ngnDelta > 0
                ? `➕ <b>Added:</b> <code>${formatMoney(ngnDelta, 'NGN')}</code>\n`
                : usdDelta > 0
                    ? `➕ <b>Added:</b> <code>${formatMoney(usdDelta, 'USD')}</code>\n`
                    : '';

            await bot.telegram.sendMessage(
                targetChatId,
                `${title}\n\n` +
                `${deltaLine}` +
                `🇳🇬 <b>NGN Balance:</b> <code>${formatMoney(nextSnap.ngn, 'NGN')}</code>\n` +
                `💵 <b>USD Balance:</b> <code>${formatMoney(nextSnap.usd, 'USD')}</code>`,
                {
                    parse_mode: 'HTML',
                    ...Markup.inlineKeyboard([
                        [Markup.button.callback('📱 Buy SMS Number', 'action_buy_menu')],
                        [Markup.button.callback('💰 View Wallet', 'action_refresh_balance')]
                    ])
                }
            );
        } catch (error) {
            console.error('[Socket Balance] Notification error:', error.message);
        }
    });

    // ── 4. Telegram Unlinked Event ──────────────────────────────────────────
    onEvent('telegram_unlinked', (data) => {
        if (data && data.telegramId) {
            clearSession(data.telegramId);
        }
    });
}

module.exports = {
    setupRealtimeListeners
};
