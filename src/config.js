import fs from 'node:fs';
import path from 'node:path';

// Tiny .env loader (no dependency). Real environment variables win.
export function loadDotEnv(file = path.resolve('.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

export function readConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const demo = env.DEMO === '1';
  const port = Number(env.PORT || 3000);
  const cfg = {
    demo,
    port,
    host: env.HOST || '0.0.0.0',
    // Public address of this server. Chapa needs it for callback/return URLs and
    // the webhook you configure in the Chapa dashboard: <PUBLIC_URL>/webhooks/chapa
    publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    dbFile: env.DB_FILE || (demo ? ':memory:' : path.resolve('data/kiosk.db')),
    businessName: env.BUSINESS_NAME || 'Selam Bakery',
    // chapa | mock | none   (none = SMS-only, static Telebirr number/QR shown to customers)
    gateway: env.GATEWAY || (env.CHAPA_SECRET_KEY ? 'chapa' : 'mock'),
    chapa: {
      apiBase: (env.CHAPA_API_BASE || 'https://api.chapa.co/v1').replace(/\/$/, ''),
      secretKey: env.CHAPA_SECRET_KEY || '',
      webhookSecret: env.CHAPA_WEBHOOK_SECRET || '',
      // Chapa requires an email on initialize for some accounts; a placeholder is used for walk-in customers.
      placeholderEmail: env.CHAPA_PLACEHOLDER_EMAIL || '',
    },
    mock: {
      webhookDelayMs: Number(env.MOCK_WEBHOOK_DELAY_MS || 400),
      webhookSecret: env.CHAPA_WEBHOOK_SECRET || 'mock-webhook-secret',
    },
    // Static payment instructions shown in SMS-only mode
    staticPay: {
      telebirrNumber: env.TELEBIRR_MERCHANT_NUMBER || '',
      qrText: env.STATIC_QR_TEXT || '',
    },
    sms: {
      deviceToken: env.SMS_DEVICE_TOKEN || (demo ? 'demo-device' : ''),
      // Only messages from these senders are accepted (comma separated). Set to Telebirr's official sender ID.
      allowedSenders: (env.SMS_ALLOWED_SENDERS || '127').split(',').map((s) => s.trim()).filter(Boolean),
      matchWindowMin: Number(env.SMS_MATCH_WINDOW_MIN || 10),
    },
    pollMs: Number(env.POLL_MS || 2000),
    pollForMin: Number(env.POLL_FOR_MIN || 15),
    unpaidAfterMin: Number(env.UNPAID_AFTER_MIN || 5),
    telegram: {
      botToken: env.TELEGRAM_BOT_TOKEN || '',
      chatId: env.TELEGRAM_CHAT_ID || '',
      apiBase: (env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, ''),
      // Local Addis Ababa time (24h, international clock) to send the daily report automatically
      sendAt: env.REPORT_SEND_AT || '',
    },
    ownerPin: env.OWNER_PIN || '',
    cookieSecure: env.COOKIE_SECURE === '1',
  };
  if (cfg.gateway === 'chapa' && !cfg.chapa.secretKey) {
    throw new Error('GATEWAY=chapa needs CHAPA_SECRET_KEY');
  }
  if (!['chapa', 'mock', 'none'].includes(cfg.gateway)) throw new Error('GATEWAY must be chapa, mock or none');
  return cfg;
}
