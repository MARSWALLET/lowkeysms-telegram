const apiClient = require('../api/client');
const { formatBalances } = require('../utils/formatters');
const { getMainMenuKeyboard, getUnlinkedKeyboard } = require('../keyboards/mainKeyboards');
const { identifyUser } = require('../socket/socketClient');
const config = require('../config');

/**
 * Handle /start command and deep-link token processing
 */
async function handleStart(ctx) {
    const telegramId = ctx.from.id;
    const username = ctx.from.username || '';
    const firstName = ctx.from.first_name || '';
    const text = ctx.message ? ctx.message.text : '';
    const parts = text.split(' ');
    const startPayload = parts.length > 1 ? parts[1].trim() : '';

    // 1. Check if deep link token provided: /start link_GV-XXXX
    if (startPayload && (startPayload.startsWith('link_') || startPayload.startsWith('GV-'))) {
        const token = startPayload.replace(/^link_/, '').trim();
        console.log(`[Bot /start] Deep link payload received: raw="${startPayload}", token="${token}", user="${username}" (${telegramId})`);
        await ctx.reply('⏳ Connecting your Telegram account to LowkeySMS...');

        try {
            const result = await apiClient.verifyLink(token, telegramId, username, firstName);
            console.log(`[Bot /start] verifyLink result:`, result);
            if (result.success) {
                // Inform backend socket to track this user
                if (result.user && result.user.id) {
                    identifyUser(result.user.id);
                }

                const user = result.user;
                const balancesText = formatBalances(user.balances, user.currency);

                return ctx.reply(
                    `🎉 *Account Successfully Linked!*\n\n` +
                    `👤 *Name:* ${user.name}\n` +
                    `📧 *Email:* ${user.email}\n` +
                    `💱 *Primary Currency:* ${user.currency}\n\n` +
                    `💰 *Your Balances:*\n${balancesText}\n\n` +
                    `You can now buy temporary numbers, receive SMS verification codes in real-time, and manage your account right here!`,
                    {
                        parse_mode: 'Markdown',
                        ...getMainMenuKeyboard()
                    }
                );
            }
        } catch (error) {
            console.error(`[Bot /start] Linking failed:`, error.response?.data || error.message);
            const msg = error.response?.data?.message || 'Invalid or expired linking code.';
            return ctx.reply(
                `❌ *Linking Failed:*\n${msg}\n\n` +
                `Please visit your [LowkeySMS Dashboard](${config.FRONTEND_URL}/dashboard/settings) to generate a new linking code.`,
                {
                    parse_mode: 'Markdown',
                    ...getUnlinkedKeyboard()
                }
            );
        }
    }

    // 2. Check if user is already linked
    const session = await apiClient.getUserSession(telegramId);
    if (session && session.user) {
        identifyUser(session.user.id);
        const balancesText = formatBalances(session.user.balances, session.user.currency);

        return ctx.reply(
            `👋 *Welcome back, ${session.user.name}!*\n\n` +
            `🌐 *LowkeySMS SMS & Number Hub*\n` +
            `💰 *Current Balance:*\n${balancesText}\n\n` +
            `Select an option from the menu below to get started:`,
            {
                parse_mode: 'Markdown',
                ...getMainMenuKeyboard()
            }
        );
    }

    // 3. User is not linked -> Show Website Registration & Link info
    return ctx.reply(
        `👋 *Welcome to LowkeySMS!*\n\n` +
        `LowkeySMS provides high-success temporary phone numbers and long-term rentals for SMS verification (WhatsApp, Telegram, OpenAI, Google, Netflix, and 500+ services) with full *Naira (₦)* and *Dollar ($)* support.\n\n` +
        `⚠️ *Account Required:*\n` +
        `To keep your wallet secure, account creation is completed on our website.\n\n` +
        `👉 *New User?* Click below to register on our website.\n` +
        `👉 *Already have an account?* Link your account from your dashboard settings!`,
        {
            parse_mode: 'Markdown',
            ...getUnlinkedKeyboard()
        }
    );
}

/**
 * Handle manual linking command: /link <CODE>
 */
async function handleLinkCommand(ctx) {
    const text = ctx.message.text.trim();
    const parts = text.split(/\s+/);

    if (parts.length < 2) {
        return ctx.reply(
            `ℹ️ *How to link your account:*\n\n` +
            `1. Log in to [LowkeySMS](${config.FRONTEND_URL})\n` +
            `2. Go to *Dashboard* ➔ *Settings* ➔ *Connect Telegram*\n` +
            `3. Copy your 6-character code and send it here as:\n` +
            `\`/link GV-XXXXXX\`\n\n` +
            `Or simply click the one-click connect button in your dashboard!`,
            {
                parse_mode: 'Markdown',
                ...getUnlinkedKeyboard()
            }
        );
    }

    const token = parts[1].trim();
    const telegramId = ctx.from.id;
    const username = ctx.from.username || '';
    const firstName = ctx.from.first_name || '';

    try {
        const result = await apiClient.verifyLink(token, telegramId, username, firstName);
        if (result.success) {
            if (result.user?.id) identifyUser(result.user.id);
            const user = result.user;
            const balancesText = formatBalances(user.balances, user.currency);

            return ctx.reply(
                `🎉 *Account Successfully Linked!*\n\n` +
                `👤 *Name:* ${user.name}\n` +
                `💰 *Your Balances:*\n${balancesText}`,
                {
                    parse_mode: 'Markdown',
                    ...getMainMenuKeyboard()
                }
            );
        }
    } catch (error) {
        const msg = error.response?.data?.message || 'Invalid or expired code.';
        return ctx.reply(`❌ *Failed to link:* ${msg}`, { parse_mode: 'Markdown' });
    }
}

/**
 * Handle /unlink command
 */
async function handleUnlinkCommand(ctx) {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('ℹ️ You do not have any LowkeySMS account linked.', getUnlinkedKeyboard());
    }

    try {
        await apiClient.unlinkAccount(session.token);
        apiClient.clearSession(telegramId);

        return ctx.reply(
            '✅ *Your Telegram account has been disconnected from LowkeySMS.*',
            {
                parse_mode: 'Markdown',
                ...getUnlinkedKeyboard()
            }
        );
    } catch (error) {
        return ctx.reply('❌ Error unlinking account. Please try again or unlink from the website dashboard.');
    }
}

/**
 * Handle "How to Link" callback button
 */
async function handleHowToLinkCallback(ctx) {
    await ctx.answerCbQuery();
    return ctx.reply(
        `📖 *How to Link Your Account:*\n\n` +
        `1️⃣ Register or Log in at [LowkeySMS](${config.FRONTEND_URL})\n` +
        `2️⃣ Go to *Settings* ➔ *Telegram Integration*\n` +
        `3️⃣ Click *"Connect Telegram"* to link automatically with one click!\n\n` +
        `Once linked, you can check balances, buy numbers, and receive instant SMS notifications directly in this chat!`,
        {
            parse_mode: 'Markdown',
            ...getUnlinkedKeyboard()
        }
    );
}

module.exports = {
    handleStart,
    handleLinkCommand,
    handleUnlinkCommand,
    handleHowToLinkCallback
};
