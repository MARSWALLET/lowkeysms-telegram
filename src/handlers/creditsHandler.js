const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const { formatMoney } = require('../utils/formatters');
const { getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');

// Predefined quick top-up tiers for USD and NGN
const TOPUP_TIERS = {
    USD: [
        { label: '$5.00', value: 5 },
        { label: '$10.00', value: 10 },
        { label: '$20.00', value: 20 },
        { label: '$50.00', value: 50 }
    ],
    NGN: [
        { label: '₦5,000', value: 5000 },
        { label: '₦10,000', value: 10000 },
        { label: '₦25,000', value: 25000 },
        { label: '₦50,000', value: 50000 }
    ]
};

/**
 * Display Telecom & Rental Credits Hub
 */
async function handleCreditsMenu(ctx) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ Please link your LowkeySMS account to manage credits.', getUnlinkedKeyboard());
    }

    try {
        const creditRes = await apiClient.getCreditBalance(session.token);
        const credits = creditRes.credits || session.user?.balances?.credits || 0;
        const currency = (session.user?.currency || 'USD').toUpperCase();
        const tiers = TOPUP_TIERS[currency] || TOPUP_TIERS.USD;

        const text =
            `🪙 *Telecom & Rental Credits*\n\n` +
            `Your current credit balance:\n` +
            `⚡ *Available Credits:* \`${formatMoney(credits, currency)}\`\n\n` +
            `*What are Telecom Credits used for?*\n` +
            `• 📤 Outbound SMS messaging from dedicated rental numbers\n` +
            `• 📞 Outbound voice calls & forwarding on Telnyx numbers\n` +
            `• 🔁 Automated rental renewals\n\n` +
            `*Instant Top-Up:* (Transfers funds from your main ${currency} wallet)`;

        const topupButtons = [];
        for (let i = 0; i < tiers.length; i += 2) {
            const row = [
                Markup.button.callback(`➕ ${tiers[i].label}`, `topup_credit_${tiers[i].value}`)
            ];
            if (tiers[i + 1]) {
                row.push(
                    Markup.button.callback(`➕ ${tiers[i + 1].label}`, `topup_credit_${tiers[i + 1].value}`)
                );
            }
            topupButtons.push(row);
        }

        topupButtons.push([
            Markup.button.callback('📜 Usage History', 'action_credit_history'),
            Markup.button.callback('🏠 Wallet Menu', 'action_refresh_balance')
        ]);

        if (ctx.callbackQuery) {
            await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(topupButtons) });
        } else {
            await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(topupButtons) });
        }
    } catch (error) {
        await ctx.reply(`❌ *Error loading credits:* ${error.response?.data?.message || error.message}`);
    }
}

/**
 * Execute Instant Credit Top-up
 */
async function handleQuickCreditTopup(ctx) {
    const amount = parseFloat(ctx.match[1]);
    await ctx.answerCbQuery('Processing credit top-up...');
    const telegramId = ctx.from.id;

    const session = await apiClient.getUserSession(telegramId);
    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    const currency = (session.user?.currency || 'USD').toUpperCase();
    const formattedAmount = formatMoney(amount, currency);

    try {
        const result = await apiClient.topupCredits(session.token, amount);

        if (result.success) {
            const newCredits = result.credits || (session.user?.balances?.credits || 0) + amount;
            const newMain = result.mainBalance !== undefined ? formatMoney(result.mainBalance, currency) : 'Updated';

            const successText =
                `🎉 *Credits Topped Up Successfully!*\n\n` +
                `⚡ *Added:* \`+${formattedAmount}\`\n` +
                `🪙 *New Telecom Credits:* \`${formatMoney(newCredits, currency)}\`\n` +
                `💵 *Remaining ${currency} Main Wallet:* \`${newMain}\`\n\n` +
                `Your credits are now ready for rental renewals, SMS, and calls.`;

            await ctx.editMessageText(successText, {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('🪙 Manage Credits', 'action_credits_menu')],
                    [Markup.button.callback('⏳ Go to Rentals', 'action_rentals_menu')],
                    [Markup.button.callback('🔙 Main Menu', 'action_main_menu')]
                ])
            });
        } else {
            throw new Error(result.message || 'Top-up failed');
        }
    } catch (error) {
        const errorMsg = error.response?.data?.message || error.message || 'Top-up failed';
        await ctx.editMessageText(
            `❌ *Credit Top-up Failed:*\n\n${errorMsg}`,
            {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.url('💳 Fund Main Wallet', `${apiClient.FRONTEND_URL || 'https://lowkeysms.com'}/dashboard/wallet`)],
                    [Markup.button.callback('🔙 Back to Credits', 'action_credits_menu')]
                ])
            }
        );
    }
}

/**
 * View Credit Transaction History
 */
async function handleCreditHistory(ctx) {
    await ctx.answerCbQuery();
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) return ctx.reply('⚠️ Session expired.', getUnlinkedKeyboard());

    try {
        const res = await apiClient.getCreditHistory(session.token);
        const transactions = res.transactions || [];

        if (transactions.length === 0) {
            return ctx.reply(
                `📜 *Credit Transaction History*\n\n_No credit transactions found yet._`,
                {
                    parse_mode: 'Markdown',
                    ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Back to Credits', 'action_credits_menu')]])
                }
            );
        }

        let historyText = `📜 *Recent Telecom Credit Transactions (${transactions.length}):*\n\n`;

        transactions.slice(0, 8).forEach((tx, idx) => {
            const date = new Date(tx.createdAt).toLocaleDateString();
            const type = tx.type === 'credit_topup' ? '⚡ Top-up' : '📤 Usage';
            const amount = formatMoney(tx.amount, tx.currency || 'USD');

            historyText +=
                `*${idx + 1}.* ${type} — \`${amount}\` (${date})\n` +
                `   _${tx.description || 'Credit transaction'}_\n` +
                `   Balance: \`${formatMoney(tx.balanceAfter, tx.currency || 'USD')}\`\n\n`;
        });

        await ctx.reply(historyText, {
            parse_mode: 'Markdown',
            ...Markup.inlineKeyboard([
                [Markup.button.callback('🔄 Refresh History', 'action_credit_history')],
                [Markup.button.callback('🔙 Back to Credits', 'action_credits_menu')]
            ])
        });
    } catch (error) {
        await ctx.reply(`❌ *Could not fetch history:* ${error.response?.data?.message || error.message}`);
    }
}

module.exports = {
    handleCreditsMenu,
    handleQuickCreditTopup,
    handleCreditHistory
};
