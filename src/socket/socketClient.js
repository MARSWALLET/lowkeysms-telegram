const { io } = require('socket.io-client');
const config = require('../config');

let socket = null;
let heartbeatInterval = null;
let lastErrorLogTime = 0;
const eventListeners = new Map(); // eventName -> Set of callback functions
const identifiedUsers = new Set(); // Set of user IDs to auto-resubscribe on reconnect

/**
 * Initialize Socket.io connection to LowkeySMS Backend
 */
function initSocket(bot) {
    if (socket) return socket;

    console.log(`[Socket.io] Connecting to LowkeySMS Backend at ${config.BACKEND_WS_URL}...`);

    socket = io(config.BACKEND_WS_URL, {
        path: '/socket.io',
        transports: ['websocket', 'polling'],
        forceNew: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 10000,
        timeout: 20000,
        rejectUnauthorized: false,
        auth: {
            serverKey: config.BOT_INTERNAL_SECRET
        },
        extraHeaders: {
            'User-Agent': 'LowkeySMS-Telegram-Bot/1.0',
            'x-bot-secret': config.BOT_INTERNAL_SECRET
        }
    });

    socket.on('connect', () => {
        console.log(`[Socket.io] Connected successfully! Socket ID: ${socket.id}`);

        // Automatically re-identify all users upon reconnect
        if (identifiedUsers.size > 0) {
            socket.emit('identify', Array.from(identifiedUsers));
            console.log(`[Socket.io] Auto-resubscribed ${identifiedUsers.size} user room(s) on reconnection.`);
        }

        // Keep connection warm across Cloudflare / Traefik / Coolify reverse proxies
        if (heartbeatInterval) clearInterval(heartbeatInterval);
        heartbeatInterval = setInterval(() => {
            if (socket && socket.connected) {
                socket.emit('heartbeat', { clientTime: Date.now() });
            }
        }, 20000);
    });

    socket.on('heartbeat_ack', (data) => {
        // Heartbeat acknowledged by backend
    });

    socket.on('connect_error', (error) => {
        const now = Date.now();
        // Debounce logs so connection attempts don't flood the terminal
        if (now - lastErrorLogTime > 15000) {
            console.warn(`[Socket.io] Connection notice: ${error.message} (retrying automatically in background)`);
            lastErrorLogTime = now;
        }
    });

    socket.on('disconnect', (reason) => {
        if (heartbeatInterval) clearInterval(heartbeatInterval);
        console.warn(`[Socket.io] Disconnected (${reason}). Auto-reconnecting...`);
    });

    // ── Global OTP Event Listener ───────────────────────────────────────────
    socket.on('otp_received', (data) => {
        console.log(`[Socket.io] Real-time OTP received:`, data);
        emitEvent('otp_received', data);
    });

    // ── Rental Chat Message Listener ────────────────────────────────────────
    socket.on('chat_message_received', (data) => {
        console.log(`[Socket.io] Real-time chat message received:`, data);
        emitEvent('chat_message_received', data);
    });

    // ── Rental SMS Event Listener ───────────────────────────────────────────
    socket.on('rental_message_received', (data) => {
        console.log(`[Socket.io] Real-time rental SMS received:`, data);
        emitEvent('rental_message_received', data);
    });

    // ── Global Balance Updated Listener ─────────────────────────────────────
    socket.on('balance_updated', (data) => {
        console.log(`[Socket.io] Balance updated event:`, data);
        emitEvent('balance_updated', data);
    });

    // ── Telegram Linked Real-time Listener ──────────────────────────────────
    socket.on('telegram_linked', (data) => {
        console.log(`[Socket.io] Telegram linked event:`, data);
        emitEvent('telegram_linked', data);
    });

    // ── Telegram Unlinked Real-time Listener ────────────────────────────────
    socket.on('telegram_unlinked', (data) => {
        console.log(`[Socket.io] Telegram unlinked event:`, data);
        emitEvent('telegram_unlinked', data);
    });

    return socket;
}

/**
 * Register a listener for socket events inside bot handlers
 */
function onEvent(eventName, callback) {
    if (!eventListeners.has(eventName)) {
        eventListeners.set(eventName, new Set());
    }
    eventListeners.get(eventName).add(callback);

    // Return unregister function
    return () => {
        const listeners = eventListeners.get(eventName);
        if (listeners) {
            listeners.delete(callback);
        }
    };
}

/**
 * Internal event emitter to dispatch to registered bot handlers
 */
function emitEvent(eventName, payload) {
    const listeners = eventListeners.get(eventName);
    if (listeners) {
        listeners.forEach(cb => {
            try {
                cb(payload);
            } catch (err) {
                console.error(`[Socket.io] Error in listener for event ${eventName}:`, err);
            }
        });
    }
}

/**
 * Instruct backend to join a specific user's room and remember for auto-reconnect
 */
function identifyUser(userId) {
    if (!userId) return;
    identifiedUsers.add(userId.toString());
    if (socket && socket.connected) {
        socket.emit('identify', userId.toString());
    }
}

module.exports = {
    initSocket,
    onEvent,
    identifyUser,
    getSocket: () => socket
};
