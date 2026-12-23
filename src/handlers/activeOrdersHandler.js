const { Markup } = require('telegraf');
const apiClient = require('../api/client');
const { getRemainingTime, getCountryFlag } = require('../utils/formatters');
const { getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');

/**
 * Handle Active Numbers View
 */
async function handleActiveOrders(ctx) {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply(
            '⚠️ Please link your LowkeySMS account to view active numbers.',
            getUnlinkedKeyboard()
        );
    }

    try {
        const res = await apiClient.getMyNumbers(session.token);
        const numbers = res.data || res.numbers || (Array.isArray(res) ? res : []);

        const activeList = numbers.filter(n => n.status === 'active' || n.status === 'waiting');

        if (activeList.length === 0) {
            const emptyText =
                `📋 *No Active Numbers*\n\n` +
                `You do not have any active or waiting numbers at the moment.\n\n` +
                `Click below to buy a new number:`;

            return ctx.reply(emptyText, {
                parse_mode: 'Markdown',
                ...Markup.inlineKeyboard([
                    [Markup.button.callback('📱 Buy SMS Number', 'action_buy_menu')],
                    [Markup.button.callback('🔙 Main Menu', 'action_main_menu')]
                ])
            });
        }

        let listText = `📋 *Your Active Numbers (${activeList.length}):*\n\n`;

        const keyboard = [];

        activeList.slice(0, 5).forEach((item, index) => {
            const flag = getCountryFlag(item.countryCode || item.country || 'US');
            const service = item.serviceName || item.service || 'Service';
            const phone = item.phoneNumber || 'Number';
            const remaining = getRemainingTime(item.expiresAt);

            listText +=
                `*${index + 1}.* ${flag} \`${phone}\`\n` +
                `   🏢 Service: *${service}*\n` +
                `   ⏳ Time Left: \`${remaining}\`\n\n`;

            keyboard.push([
                Markup.button.callback(`🔄 Check ${service}`, `check_otp_${item._id || item.id}`),
                Markup.button.callback(`❌ Cancel`, `cancel_num_${item._id || item.id}`)
            ]);
        });

        keyboard.push([Markup.button.callback('📱 Buy Another Number', 'action_buy_menu')]);

        await ctx.reply(listText, {
            parse_mode: 'Markdown',
            ...Markup.inlineKeyboard(keyboard)
        });
    } catch (error) {
        console.error('Active orders error:', error);
        await ctx.reply(`❌ *Could not fetch active numbers:* ${error.response?.data?.message || error.message}`, {
            parse_mode: 'Markdown'
        });
    }
}

module.exports = {
    handleActiveOrders
};
