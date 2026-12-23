const dotenv = require('dotenv');
dotenv.config();

module.exports = {
    BOT_TOKEN: process.env.BOT_TOKEN || '',
    BACKEND_API_URL: (process.env.BACKEND_API_URL || 'http://localhost:5000').replace(/\/$/, ''),
    BACKEND_WS_URL: (process.env.BACKEND_WS_URL || 'http://localhost:5000').replace(/\/$/, ''),
    BOT_INTERNAL_SECRET: process.env.BOT_INTERNAL_SECRET || 'lowkeysms_bot_secret_2026',
    FRONTEND_URL: (process.env.FRONTEND_URL || 'https://lowkeysms.com').replace(/\/$/, ''),
    PORT: process.env.PORT || 3005,
    ENABLE_API_ENCRYPTION: process.env.ENABLE_API_ENCRYPTION === 'true' || true,
    API_ENCRYPTION_KEY: process.env.API_ENCRYPTION_KEY || 'aa4b4bcab9aa4802c8b4ae58dff39f06ba8a22d58fa11e3fc84e904a458cb155'
};
