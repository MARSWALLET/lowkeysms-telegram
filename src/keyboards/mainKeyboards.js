const { Markup } = require('telegraf');
const config = require('../config');

/**
 * Main dashboard keyboard for authenticated/linked users
 */
function getMainMenuKeyboard() {
    return Markup.keyboard([
        ['📱 Buy SMS Number', '🔥 Offers & USA Cheap'],
        ['⏳ Long-Term Rentals', '📋 Active Numbers'],
        ['💰 Wallet & Top-up', '🌐 My eSIMs'],
        ['⚙️ Account & Settings', '❓ Help & Support']
    ]).resize();
}

/**
 * Redirection & Linking keyboard for unlinked / new users
 */
function getUnlinkedKeyboard() {
    return Markup.inlineKeyboard([
        [
            Markup.button.url('🌐 Register', `${config.FRONTEND_URL}/auth/register`),
            Markup.button.url('🔑 Log In', `${config.FRONTEND_URL}/auth/login`)
        ],
        [
            Markup.button.callback('🔗 How to Link', 'action_how_to_link'),
            Markup.button.url('💬 Support', `${config.FRONTEND_URL}/support`)
        ]
    ]);
}

/**
 * Inline control buttons for active waiting number
 */
function getActiveNumberKeyboard(numberId, countryCode = null, serviceId = null) {
    const rows = [
        [
            Markup.button.callback('🔄 Check SMS', `check_otp_${numberId}`),
            Markup.button.callback('❌ Cancel & Refund', `cancel_num_${numberId}`)
        ]
    ];
    if (countryCode && serviceId) {
        rows.push([
            Markup.button.callback('🔁 Buy Same Again', `buy_srv_${countryCode}_${serviceId}`),
            Markup.button.callback('📱 Buy Another', 'action_buy_menu')
        ]);
    } else {
        rows.push([
            Markup.button.callback('📱 Buy Another', 'action_buy_menu'),
            Markup.button.callback('🏠 Main Menu', 'action_main_menu')
        ]);
    }
    return Markup.inlineKeyboard(rows);
}

/**
 * Wallet action keyboard
 */
function getWalletKeyboard(currency = 'USD') {
    const isNgn = String(currency || '').toUpperCase() === 'NGN';
    const rows = [];
    if (isNgn) {
        rows.push([
            Markup.button.callback('🏦 Naira Bank Account', 'action_virtual_bank'),
            Markup.button.url('💳 Add Funds', `${config.FRONTEND_URL}/dashboard/wallet`)
        ]);
    } else {
        rows.push([
            Markup.button.url('💳 Add Funds', `${config.FRONTEND_URL}/dashboard/wallet`),
            Markup.button.callback('🪙 Credits Hub', 'action_credits_menu')
        ]);
    }
    rows.push([
        Markup.button.callback('🧾 Transactions', 'action_transactions'),
        ...(isNgn ? [Markup.button.callback('🪙 Credits Hub', 'action_credits_menu')] : [Markup.button.callback('🌐 My eSIMs', 'action_my_esims')])
    ]);
    rows.push([
        Markup.button.callback('🔄 Refresh', 'action_refresh_balance'),
        Markup.button.callback('🏠 Main Menu', 'action_main_menu')
    ]);
    return Markup.inlineKeyboard(rows);
}

module.exports = {
    getMainMenuKeyboard,
    getUnlinkedKeyboard,
    getActiveNumberKeyboard,
    getWalletKeyboard
};
