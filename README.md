# LowkeySMS Telegram Bot

A standalone, high-performance Telegram Bot for **LowkeySMS** that integrates directly with the main backend API and leverages **Socket.io** for real-time OTP delivery, with full **Naira (₦)** and **Dollar ($)** multi-currency support.

---

## Features

- 🔗 **Secure Account Linking**: 1-click account linking from the LowkeySMS dashboard (`/start link_GV-XXXXXX`) or manual 6-character code (`/link GV-XXXXXX`).
- 🌐 **Centralized Website Signup**: Unregistered users are cleanly directed to `https://lowkeysms.com/register`.
- ⚡ **Real-Time OTP Push (Socket.io)**: Zero polling. When an SMS arrives from any provider (SMSPool, Telnyx, HeroSMS), the backend emits `otp_received` via WebSocket, and the Telegram bot automatically edits the card and sends an instant sound notification with copyable code (`🔑 849201`).
- 🇳🇬 **💵 Dual Currency Support**: Native support for Naira (`₦`) and US Dollar (`$`), including accurate price conversion, user discounts, and multi-currency balance breakdowns.
- 📱 **Interactive SMS Purchase Flow**:
  - Country selection (US, UK, CA, NG, NL, DE, etc. with flags)
  - Service selection (WhatsApp, Telegram, OpenAI, Google, Netflix, Binance, etc.)
  - Real-time price calculation & balance check
  - 1-click Cancellation and automatic refunds
- 💼 **Multi-currency Wallet**: Check USD, NGN, and Credits balances with direct deposit shortcuts.
- 📋 **Active Orders Tracker**: View live count-down timers and check status on active numbers.

---

## Project Structure

```text
telegram-lowkeysms/
├── .env                  # Configuration (Bot token, backend URL, secrets)
├── package.json          # Node.js dependencies (telegraf, socket.io-client, axios)
├── src/
│   ├── index.js          # Bot entrypoint & command registration
│   ├── config.js         # Environment & constant management
│   ├── api/
│   │   └── client.js     # Backend REST API client & session cache
│   ├── socket/
│   │   └── socketClient.js # Socket.io real-time event consumer
│   ├── keyboards/
│   │   └── mainKeyboards.js # Telegram reply & inline keyboards
│   ├── handlers/
│   │   ├── startHandler.js  # /start, /link, /unlink, website redirection
│   │   ├── buyHandler.js    # Interactive SMS purchase wizard & active orders
│   │   ├── otpHandler.js    # Real-time OTP & balance event listener
│   │   ├── walletHandler.js # Dual currency balance card & deposit links
│   │   └── activeOrdersHandler.js # Active numbers view
│   └── utils/
│       └── formatters.js    # Currency formatting (₦ / $), flags, countdowns
└── README.md
```

---

## Setup & Running

### 1. Install Dependencies
```bash
cd telegram-lowkeysms
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:
```env
BOT_TOKEN=your_telegram_bot_token_from_botfather
BACKEND_API_URL=http://localhost:5000
BACKEND_WS_URL=http://localhost:5000
BOT_INTERNAL_SECRET=lowkeysms_bot_secret_2026
FRONTEND_URL=https://lowkeysms.com
PORT=3005
```

### 3. Start the Bot
```bash
# Development mode with auto-reload
npm run dev

# Production mode
npm start
```
