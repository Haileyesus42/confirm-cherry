import { addisDay, addisTime } from './util.js';

export async function sendTelegram(cfg, text, { fetchImpl = globalThis.fetch } = {}) {
  const { botToken, chatId, apiBase } = cfg.telegram;
  if (!botToken || !chatId) throw new Error('Telegram is not set up (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)');
  const res = await fetchImpl(`${apiBase}/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) throw new Error(`Telegram send failed (${res.status}): ${json.description || 'unknown error'}`);
  return true;
}

// Sends the daily report once a day at cfg.telegram.sendAt (Addis Ababa time, HH:MM).
export function startDailyReport(ledger, cfg, { lang = 'am', logger = console } = {}) {
  if (!cfg.telegram.sendAt || !cfg.telegram.botToken) return null;
  const timer = setInterval(async () => {
    const now = ledger.now();
    if (addisTime(now) !== cfg.telegram.sendAt) return;
    const day = addisDay(now);
    const row = ledger.db.prepare("SELECT value FROM settings WHERE key = 'last_report_day'").get();
    if (row?.value === day) return;
    ledger.db.prepare("INSERT INTO settings (key, value) VALUES ('last_report_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(day);
    try {
      await sendTelegram(cfg, ledger.reportText(day, lang));
      ledger.log('report_sent', { actor: 'system', data: { day } });
    } catch (err) {
      logger.error?.(`[report] ${err.message}`);
      ledger.log('report_failed', { actor: 'system', data: { day, error: err.message } });
    }
  }, 20000);
  timer.unref?.();
  return timer;
}
