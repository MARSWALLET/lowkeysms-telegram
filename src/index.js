const { Telegraf, Markup } = require('telegraf');
const express = require('express');
const config = require('./config');
const { initSocket } = require('./socket/socketClient');
const { setupRealtimeListeners } = require('./handlers/otpHandler');
const { handleStart, handleLinkCommand, handleUnlinkCommand, handleHowToLinkCallback } = require('./handlers/startHandler');
const {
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
    handlePendingSearchText
} = require('./handlers/buyHandler');
const {
    handleRentalsMenu,
    handleRentCountrySelection,
    handleRentCountrySelected,
    handleRentNumberSelected,
    handleConfirmRentPurchase,
    handleMyRentals,
    handleViewRentalMessages,
    handleExtendPrompt,
    handleConfirmExtend,
    handleToggleAutoRenew
} = require('./handlers/rentalHandler');
const {
    handleCreditsMenu,
    handleQuickCreditTopup,
    handleCreditHistory
} = require('./handlers/creditsHandler');
const {
    handleWallet,
    handleVirtualBankAccount,
    handleTransactions,
    handleReferralShare
} = require('./handlers/walletHandler');
const {
    handleMyEsims,
    handleOffersAndCheapMenu,
    handleOfferBuy,
    handleCheapUsServices,
    handleCheapBuy,
    handleCheapCheck,
    handleCheapCancel
} = require('./handlers/extrasHandler');
const { handleActiveOrders } = require('./handlers/activeOrdersHandler');
const apiClient = require('./api/client');
const { getUnlinkedKeyboard } = require('./keyboards/mainKeyboards');
const { escapeHtml } = require('./utils/formatters');

// Validate BOT_TOKEN
if (!config.BOT_TOKEN) {
    console.warn('⚠️ WARNING: BOT_TOKEN is not set in .env! Please set your Telegram bot token.');
}

const bot = new Telegraf(config.BOT_TOKEN);

// ── Register Commands ───────────────────────────────────────────────────────
bot.command('start', handleStart);
bot.command('link', handleLinkCommand);
bot.command('unlink', handleUnlinkCommand);
bot.command('buy', handleBuyCommand);
bot.command('offers', handleOffersAndCheapMenu);
bot.command('cheap', handleCheapUsServices);
bot.command('rentals', handleRentalsMenu);
bot.command('myrentals', handleMyRentals);
bot.command('esims', handleMyEsims);
bot.command('credits', handleCreditsMenu);
bot.command('wallet', handleWallet);
bot.command('balance', handleWallet);
bot.command('bank', handleVirtualBankAccount);
bot.command('transactions', handleTransactions);
bot.command('refer', handleReferralShare);
bot.command('active', handleActiveOrders);
bot.command('orders', handleActiveOrders);

// ── Register Main Menu Keyboard Text Actions ────────────────────────────────
bot.hears('📱 Buy SMS Number', handleBuyMenu);
bot.hears('🔥 Offers & USA Cheap', handleOffersAndCheapMenu);
bot.hears('⏳ Long-Term Rentals', handleRentalsMenu);
bot.hears('📋 Active Numbers', handleActiveOrders);
bot.hears('💰 Wallet & Top-up', handleWallet);
bot.hears('🌐 My eSIMs', handleMyEsims);

bot.hears('⚙️ Account & Settings', async (ctx) => {
    const telegramId = ctx.from.id;
    const session = await apiClient.getUserSession(telegramId);

    if (!session || !session.token) {
        return ctx.reply('⚠️ You do not have an account linked.', getUnlinkedKeyboard());
    }

    const user = session.user;
    return ctx.reply(
        `⚙️ <b>Account Settings &amp; Status</b>\n\n` +
        `👤 <b>Name:</b> ${escapeHtml(user.name)}\n` +
        `📧 <b>Email:</b> ${escapeHtml(user.email)}\n` +
        `🆔 <b>Telegram ID:</b> <code>${telegramId}</code>\n` +
        `💱 <b>Currency:</b> <b>${escapeHtml(user.currency || 'USD')}</b>\n\n` +
        `🔗 <b>Web Dashboard:</b> <a href="${config.FRONTEND_URL}/dashboard">lowkeysms.com</a>\n\n` +
        `<i>To unlink this Telegram account from LowkeySMS, send</i> <code>/unlink</code>.`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.url('🌐 Open Web Dashboard', `${config.FRONTEND_URL}/dashboard`)],
                [
                    Markup.button.callback('🧾 Transactions', 'action_transactions'),
                    Markup.button.callback('🌐 My eSIMs', 'action_my_esims')
                ],
                [Markup.button.callback('❌ Unlink Account', 'action_confirm_unlink')]
            ])
        }
    );
});

bot.hears('❓ Help & Support', (ctx) => {
    return ctx.reply(
        `❓ <b>LowkeySMS Help &amp; Support</b>\n\n` +
        `• <b>Instant SMS Numbers:</b> Tap <b>📱 Buy SMS Number</b> or type <code>/buy whatsapp</code> / <code>/buy us openai</code>.\n` +
        `• <b>Offers &amp; USA Server 1:</b> Tap <b>🔥 Offers &amp; USA Cheap</b> for discounted US numbers &amp; active promos.\n` +
        `• <b>Long-Term Rentals:</b> Tap <b>⏳ Long-Term Rentals</b> to keep a dedicated line for repeat logins.\n` +
        `• <b>Automatic Refunds:</b> If no SMS arrives before expiry or you cancel, 100% refunds automatically to your wallet.\n` +
        `• <b>Multi-Currency:</b> Full <b>Naira (₦)</b> bank transfer &amp; <b>US Dollar ($)</b> support.\n` +
        `• <b>Support Desk:</b> <a href="${config.FRONTEND_URL}/support">lowkeysms.com/support</a>`,
        {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
                [Markup.button.url('💬 Contact Support', `${config.FRONTEND_URL}/support`)]
            ])
        }
    );
});

// ── Register Callback Queries ───────────────────────────────────────────────
bot.action('action_how_to_link', handleHowToLinkCallback);
bot.action('action_buy_menu', handleBuyMenu);
bot.action('action_search_country', handleSearchCountryPrompt);
bot.action(/^search_srv_([A-Za-z0-9]+)$/, handleSearchServicePrompt);
bot.action('action_all_countries', handleAllCountries);
bot.action(/^all_countries_page_([0-9]+)$/, handleAllCountries);
bot.action(/^buy_country_([A-Za-z0-9]+)$/, handleCountrySelected);
bot.action(/^buy_country_page_([A-Za-z0-9]+)_([0-9]+)$/, handleCountrySelected);
bot.action(/^buy_srv_([A-Za-z0-9]+)_([A-Za-z0-9_]+)$/, handleServiceSelected);
bot.action(/^confirm_buy_([A-Za-z0-9]+)_([A-Za-z0-9_]+)$/, handleConfirmPurchase);
bot.action(/^check_otp_([A-Za-z0-9_]+)$/, handleCheckOtp);
bot.action(/^cancel_num_([A-Za-z0-9_]+)$/, handleCancelNumber);

// Offers, USA Server 1 & eSIMs Callbacks
bot.action('action_offers_menu', handleOffersAndCheapMenu);
bot.action(/^buy_offer_([A-Za-z0-9_-]+)$/, handleOfferBuy);
bot.action(/^cheap_us_page_([0-9]+)$/, handleCheapUsServices);
bot.action(/^cheap_buy_([A-Za-z0-9_-]+)$/, handleCheapBuy);
bot.action(/^cheap_check_([A-Za-z0-9_-]+)$/, handleCheapCheck);
bot.action(/^cheap_cancel_([A-Za-z0-9_-]+)$/, handleCheapCancel);
bot.action('action_my_esims', handleMyEsims);

// Wallet, Bank Account & Transactions Callbacks
bot.action('action_virtual_bank', handleVirtualBankAccount);
bot.action('action_transactions', handleTransactions);
bot.action('action_refer_share', handleReferralShare);

// Rentals Callbacks
bot.action('action_rentals_menu', handleRentalsMenu);
bot.action('action_rent_choose_country', handleRentCountrySelection);
bot.action(/^rent_country_([A-Za-z0-9]+)$/, handleRentCountrySelected);
bot.action(/^rent_page_([A-Za-z0-9]+)_([0-9]+)$/, handleRentCountrySelected);
bot.action(/^rent_pick_([A-Za-z0-9]+)_([A-Za-z0-9_]+)$/, handleRentNumberSelected);
bot.action(/^confirm_rent_([A-Za-z0-9]+)_([0-9]+)_([A-Za-z0-9_]+)$/, handleConfirmRentPurchase);
bot.action('action_my_rentals', handleMyRentals);
bot.action(/^rent_view_msgs_([A-Za-z0-9_]+)$/, handleViewRentalMessages);
bot.action(/^rent_extend_prompt_([A-Za-z0-9_]+)$/, handleExtendPrompt);
bot.action(/^confirm_extend_([A-Za-z0-9_]+)_([0-9]+)$/, handleConfirmExtend);
bot.action(/^rent_toggle_autorenew_([A-Za-z0-9_]+)$/, handleToggleAutoRenew);

// Telecom & Rental Credits Callbacks
bot.action('action_credits_menu', handleCreditsMenu);
bot.action(/^topup_credit_([0-9.]+)$/, handleQuickCreditTopup);
bot.action('action_credit_history', handleCreditHistory);

bot.action('action_refresh_balance', handleWallet);
bot.action('action_main_menu', handleStart);
bot.action('noop', (ctx) => ctx.answerCbQuery());

bot.action('action_support', (ctx) => {
    ctx.answerCbQuery();
    return ctx.reply(
        `💬 <b>Need help?</b> Visit our support center at <a href="${config.FRONTEND_URL}/support">LowkeySMS Support</a>`,
        { parse_mode: 'HTML' }
    );
});

bot.action('action_confirm_unlink', async (ctx) => {
    await ctx.answerCbQuery();
    return handleUnlinkCommand(ctx);
});

// ── Handle Interactive Search Replies ───────────────────────────────────────
bot.on('text', async (ctx, next) => {
    try {
        const handled = await handlePendingSearchText(ctx);
        if (handled) return;
    } catch (err) {
        console.error('[Search Text Handler] Error:', err.message);
    }
    return next();
});

// ── Global Error Handler ────────────────────────────────────────────────────
bot.catch((err, ctx) => {
    console.error(`[Bot Error] Encountered error for ${ctx.updateType}:`, err);
});

// ── Healthcheck Express Server ──────────────────────────────────────────────
const app = express();
app.get('/', (req, res) => res.send('LowkeySMS Telegram Bot is alive'));
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

const PORT = config.PORT;
app.listen(PORT, () => {
    console.log(`[HTTP] Healthcheck server running on port ${PORT}`);
});

// ── Launch Bot & Socket.io Real-time Consumer ──────────────────────────────
async function startBot() {
    try {
        // 1. Connect Socket.io client to Backend
        initSocket(bot);

        // 2. Setup Real-time OTP & Event listeners
        setupRealtimeListeners(bot);

        // 3. Launch Telegraf & Register Native Slash Command Menu
        if (config.BOT_TOKEN) {
            await bot.telegram.setMyCommands([
                { command: 'start', description: 'Open LowkeySMS main menu' },
                { command: 'buy', description: 'Buy SMS number (e.g. /buy whatsapp or /buy us openai)' },
                { command: 'offers', description: 'Active promo offers & USA Server 1 cheap numbers' },
                { command: 'active', description: 'View active waiting numbers & OTPs' },
                { command: 'rentals', description: 'Browse & manage long-term rentals' },
                { command: 'wallet', description: 'Check NGN/USD balance & deposit options' },
                { command: 'bank', description: 'View your dedicated Naira bank account' },
                { command: 'esims', description: 'View your travel eSIMs & activation codes' },
                { command: 'transactions', description: 'View recent wallet transactions' },
                { command: 'refer', description: 'Get your referral link & earn 5% on friend deposits' },
                { command: 'link', description: 'Link your LowkeySMS account' }
            ]).catch((err) => console.warn('[Bot] setMyCommands warning:', err.message));

            await bot.launch();
            console.log('🤖 LowkeySMS Telegram Bot successfully started!');
        } else {
            console.log('ℹ️ Bot token missing. Please add BOT_TOKEN in .env to launch Telegram polling.');
        }
    } catch (error) {
        console.error('Failed to launch bot:', error);
    }
}

startBot();

// Enable graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
