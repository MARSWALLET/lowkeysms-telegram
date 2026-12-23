/**
 * Format currency amount with symbol and appropriate decimal places
 * Supports USD ($), NGN (₦), and credits
 */
function formatMoney(amount, currency = 'USD') {
    const num = Number(amount) || 0;
    const cur = (currency || 'USD').toUpperCase();

    if (cur === 'NGN') {
        return `₦${num.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    } else if (cur === 'USD') {
        return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    } else {
        return `${num.toLocaleString()} ${cur}`;
    }
}

/**
 * Format dual balances (USD & NGN) in a compact, readable block
 */
function formatBalances(balances = {}, preferredCurrency = 'USD') {
    const usd = formatMoney(balances.usd || 0, 'USD');
    const ngn = formatMoney(balances.ngn || 0, 'NGN');
    const credits = (balances.credits || 0).toLocaleString();

    return `💵 *USD:* \`${usd}\`  |  🇳🇬 *NGN:* \`${ngn}\`  |  🪙 *Credits:* \`${credits}\``;
}

/**
 * Convert 2-letter country code (e.g. "US", "NG", "GB") into a Telegram flag emoji
 */
function getCountryFlag(countryCode) {
    if (!countryCode || typeof countryCode !== 'string' || countryCode.length !== 2) {
        return '🌐';
    }
    const code = countryCode.toUpperCase();
    const firstChar = String.fromCodePoint(code.charCodeAt(0) + 127397);
    const secondChar = String.fromCodePoint(code.charCodeAt(1) + 127397);
    return `${firstChar}${secondChar}`;
}

/**
 * Calculate remaining time in MM:SS format from an expiration date
 */
function getRemainingTime(expiresAt) {
    if (!expiresAt) return '00:00';
    const diff = new Date(expiresAt).getTime() - Date.now();
    if (diff <= 0) return '00:00 (Expired)';

    const totalSeconds = Math.floor(diff / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Escape HTML special characters for safe Telegram HTML parse_mode
 */
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Escape MarkdownV2 characters for safe Telegram messaging if needed
 */
function escapeMarkdown(text) {
    if (!text) return '';
    return String(text).replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&');
}

module.exports = {
    formatMoney,
    formatBalances,
    getCountryFlag,
    getRemainingTime,
    escapeHtml,
    escapeMarkdown
};
