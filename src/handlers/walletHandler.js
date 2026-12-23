const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const config = require('../config');
const { formatMoney, escapeHtml } = require('../utils/formatters');
const { getWalletKeyboard, getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');
const { identifyUser } = require('../socket/socketClient');

/**
 * Display User Wallet & Multi-currency Balances
 */
async function handleWallet(ctx) {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply(
            '⚠️ Please link your LowkeySMS account to check your balance.',
            getUnlinkedKeyboard()
        );
    }

    identifyUser(session.user.id || session.user._id);

    try {
        const profileRes = await apiClient.getProfile(session.token);
        const user = profileRes.data || profileRes.user || session.user;
        const balances = user.balances || { usd: 0, ngn: 0, credits: 0 };
        const primaryCurrency = user.currency || 'USD';

        const text =
            `💼 <b>LowkeySMS Multi-Currency Wallet</b>\n\n` +
            `👤 <b>Account:</b> ${escapeHtml(user.name)} (${escapeHtml(user.email)})\n` +
            `💱 <b>Default Currency:</b> <b>${escapeHtml(primaryCurrency)}</b>\n\n` +
            `💵 <b>US Dollar Balance:</b> <code>${formatMoney(balances.usd, 'USD')}</code>\n` +
            `🇳🇬 <b>Nigerian Naira Balance:</b> <code>${formatMoney(balances.ngn, 'NGN')}</code>\n` +
            `🪙 <b>Telecom Credits:</b> <code>${(balances.credits || 0).toLocaleString()}</code>\n\n` +
            `<i>Fund your wallet instantly via Bank Transfer, Card, or Crypto:</i>`;

        if (ctx.callbackQuery) {
            try {
                await ctx.editMessageText(text, {
                    parse_mode: 'HTML',
                    ...getWalletKeyboard(primaryCurrency)
                });
            } catch {
                // Message unchanged
            }
            await ctx.answerCbQuery('Balance refreshed!');
        } else {
            await ctx.reply(text, {
                parse_mode: 'HTML',
                ...getWalletKeyboard(primaryCurrency)
            });
        }
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        if (ctx.callbackQuery) {
            await ctx.answerCbQuery('Error: ' + msg, { show_alert: true });
        } else {
            await ctx.reply(`❌ <b>Could not fetch balance:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
        }
    }
}

/**
 * Show Dedicated Naira Virtual Bank Account (for instant bank transfers)
 */
async function handleVirtualBankAccount(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }

    try {
        const res = await apiClient.getVirtualBankAccount(session.token);
        const acct = res?.data || res?.virtualAccount || res;
        const accountNumber = acct?.accountNumber || acct?.account_number;
        const bankName = acct?.bankName || acct?.bank_name;
        const accountName = acct?.accountName || acct?.account_name;

        if (!accountNumber) {
            const text =
                `🏦 <b>Dedicated Naira Bank Account</b>\n\n` +
                `You haven't generated your permanent LowkeySMS Naira bank account yet.\n\n` +
                `Open your Web Wallet to generate one in seconds — after that, any bank transfer you send credits your Naira wallet automatically!`;
            const kb = Markup.inlineKeyboard([
                [Markup.button.url('🏦 Generate Bank Account', `${config.FRONTEND_URL}/dashboard/wallet`)],
                [Markup.button.callback('🔙 Back to Wallet', 'action_refresh_balance')]
            ]);
            return ctx.callbackQuery
                ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
                : ctx.reply(text, { parse_mode: 'HTML', ...kb });
        }

        const text =
            `🏦 <b>Your Dedicated LowkeySMS Bank Account</b>\n\n` +
            `🏛️ <b>Bank:</b> ${escapeHtml(bankName || 'LowkeySMS Partner Bank')}\n` +
            `🔢 <b>Account Number:</b> <code>${escapeHtml(accountNumber)}</code> <i>(Tap to copy)</i>\n` +
            `👤 <b>Account Name:</b> ${escapeHtml(accountName || session.user?.name || 'LowkeySMS User')}\n\n` +
            `⚡ <i>Transfer any Naira amount from OPay, PalmPay, Kuda, GTBank, Access, Zenith, or any Nigerian bank — your wallet credits automatically within seconds and you'll get a live alert right here!</i>`;

        const kb = Markup.inlineKeyboard([
            [Markup.button.callback('🔄 Check Updated Balance', 'action_refresh_balance')],
            [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
        ]);

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
            : ctx.reply(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        const text =
            `🏦 <b>Dedicated Naira Bank Account</b>\n\n` +
            `${escapeHtml(msg)}\n\n` +
            `You can view or create your dedicated bank account anytime on the Web Wallet.`;
        const kb = Markup.inlineKeyboard([
            [Markup.button.url('💳 Open Web Wallet', `${config.FRONTEND_URL}/dashboard/wallet`)],
            [Markup.button.callback('🔙 Back to Wallet', 'action_refresh_balance')]
        ]);
        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
            : ctx.reply(text, { parse_mode: 'HTML', ...kb });
    }
}

/**
 * Show Recent Wallet Transactions
 */
async function handleTransactions(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }

    try {
        const res = await apiClient.getWalletTransactions(session.token, 8);
        const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.transactions) ? res.transactions : (Array.isArray(res) ? res : []));

        if (list.length === 0) {
            const text = `🧾 <b>Recent Transactions</b>\n\nNo transactions found yet.`;
            const kb = Markup.inlineKeyboard([
                [Markup.button.callback('🔙 Back to Wallet', 'action_refresh_balance')],
                [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
            ]);
            return ctx.callbackQuery
                ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
                : ctx.reply(text, { parse_mode: 'HTML', ...kb });
        }

        const lines = list.slice(0, 8).map((tx) => {
            const type = String(tx.type || 'tx').toLowerCase();
            const isCredit = /deposit|refund|credit|bonus|referral|affiliate/.test(type);
            const icon = isCredit ? '🟢' : '🔵';
            const sign = isCredit ? '+' : '-';
            const cur = (tx.currency || session.user?.currency || 'NGN').toUpperCase();
            const amt = formatMoney(Math.abs(Number(tx.amount) || 0), cur);
            const desc = escapeHtml(String(tx.description || tx.type || 'Transaction').slice(0, 42));
            const status = escapeHtml(String(tx.status || 'completed'));
            const date = tx.createdAt ? new Date(tx.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
            return `${icon} <b>${sign}${amt}</b> · ${desc}\n    <i>${date} · ${status}</i>`;
        });

        const text = `🧾 <b>Recent Transactions</b> (Last ${lines.length})\n\n${lines.join('\n\n')}`;
        const kb = Markup.inlineKeyboard([
            [Markup.button.url('📊 Full History on Web', `${config.FRONTEND_URL}/dashboard/wallet`)],
            [
                Markup.button.callback('🔙 Wallet', 'action_refresh_balance'),
                Markup.button.callback('🏠 Main Menu', 'action_main_menu')
            ]
        ]);

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
            : ctx.reply(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        return ctx.reply(`❌ <b>Could not load transactions:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
}

/**
 * 1-Tap Viral Referral Share Card
 */
async function handleReferralShare(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account first.', getUnlinkedKeyboard());
    }

    try {
        const profileRes = await apiClient.getProfile(session.token);
        const user = profileRes.data || profileRes.user || session.user;
        const refCode = user?.referralCode || '';
        const refLink = refCode
            ? `${config.FRONTEND_URL}/auth/register?ref=${encodeURIComponent(refCode)}`
            : `${config.FRONTEND_URL}/dashboard/referrals`;

        const shareText = `I use LowkeySMS for Non-VoIP virtual numbers across 190+ countries (7,000+ services, Naira & USD, instant auto-refund if no SMS). Sign up with my link: ${refLink}`;
        const tgShareUrl = `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent('Get Non-VoIP virtual numbers across 190+ countries from ₦100 ($0.10) with auto-refund if no SMS!')}`;
        const waShareUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

        const text =
            `🎁 <b>Invite Friends &amp; Earn Commission</b>\n\n` +
            `Share your personal LowkeySMS link and earn automatically whenever your friends fund their wallet:\n\n` +
            `🔗 <code>${escapeHtml(refLink)}</code> <i>(Tap to copy)</i>\n\n` +
            `Tap below to share in 1 click:`;

        const kb = Markup.inlineKeyboard([
            [
                Markup.button.url('📲 Share on Telegram', tgShareUrl),
                Markup.button.url('💬 Share on WhatsApp', waShareUrl)
            ],
            [Markup.button.url('📊 View Referral Earnings', `${config.FRONTEND_URL}/dashboard/referrals`)],
            [Markup.button.callback('🏠 Main Menu', 'action_main_menu')]
        ]);

        return ctx.callbackQuery
            ? ctx.editMessageText(text, { parse_mode: 'HTML', ...kb })
            : ctx.reply(text, { parse_mode: 'HTML', ...kb });
    } catch (error) {
        const msg = error.response?.data?.message || error.message;
        return ctx.reply(`❌ <b>Could not load referral link:</b> ${escapeHtml(msg)}`, { parse_mode: 'HTML' });
    }
}

module.exports = {
    handleWallet,
    handleVirtualBankAccount,
    handleTransactions,
    handleReferralShare
};
