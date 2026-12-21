import fs from 'node:fs';
import path from 'node:path';
import { parseBirr } from './util.js';

// Parser for Telebirr "money received" SMS, forwarded from the kiosk owner's Android phone.
//
// Formats it handles (wording as published in several independent open-source Telebirr
// parsers; names and numbers below are placeholders):
//   Person to person:
//     "You have received ETB 500.00 from Abebe(2519****9789) on 23/10/2026 17:22:20.
//      Your transaction number is DJN07Y99ZQ. Your current E-Money Account balance is ETB 603.83."
//   Bank to Telebirr:
//     "Dear Customer, You have received ETB 1,300.00 by transaction number 2610211327 from
//      Commercial Bank of Ethiopia to your telebirr Account 09****1234 - ALMAZ T. Your current balance is ETB 1,389.83."
//   Credited wording:
//     "Your account has been credited with ETB 500.00 on 23/10/2026 17:22:20 from Abebe ..."
// Quirks handled: words glued together ("numberis"), the balance amount that follows the
// payment amount, missing space before the phone number in brackets.
//
// If Telebirr changes its wording, add extra patterns in data/sms-patterns.json without
// touching code (see loadPatterns below). Those are tried only when this parser finds nothing.

const AMOUNT = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)';
const CURRENCY = '(?:ETB|Birr|ብር)';

// Money coming in. A message must contain one of these.
const RECEIVED = /(you\s*have\s*received|has\s*been\s*credited|credited\s*with|ተቀብለዋል|ደርሶብዎታል|ገቢ\s*ተደርጓል)/i;
// Money going out (payments, transfers, airtime, packages): never counted.
const SENT = /(you\s*have\s*(?:transferred|paid|sent)|purchase\s*made|ከፍለዋል|አስተላልፈዋል|ልከዋል)/i;
const BALANCE = /(balance|ቀሪ\s*ሂሳብ)/i;

// The amount right after "received" / "credited with", currency on either side.
const AMOUNT_AFTER_VERB = new RegExp(`(?:received|credited\\s*with)\\s*(?:${CURRENCY}\\s*${AMOUNT}|${AMOUNT}\\s*${CURRENCY})`, 'i');
const ANY_AMOUNT = new RegExp(`${CURRENCY}\\s*${AMOUNT}|${AMOUNT}\\s*${CURRENCY}`, 'gi');

const TX_ID = [
  /(?:transaction|trx|ref(?:erence)?)\s*(?:number|no\.?|id)\s*(?:is)?\s*[:：፦፡-]?\s*([0-9A-Za-z]{8,24})\b/i,
  /መለያ\s*ቁጥር\s*[:：፦፡-]?\s*([0-9A-Za-z]{8,24})/,
  /(?:የግብይት|የክፍያ)?\s*ቁጥር(?:ዎ)?\s*[:：፦፡-]?\s*([0-9A-Za-z]{8,24})/,
];

const NAME = "([A-Za-z\\u1200-\\u137F][A-Za-z\\u1200-\\u137F.'’\\- ]{0,60}?)";
const PAYER = [
  new RegExp(`from\\s+${NAME}\\s*\\(([0-9*\\s.\\-]{4,20})\\)`, 'i'),
  new RegExp(`from\\s+(.{2,60}?)\\s+to\\s+your\\s+telebirr`, 'i'),
  new RegExp(`from\\s+${NAME}(?=\\s+on\\s|\\s*[.,]|$)`, 'i'),
  new RegExp(`ከ\\s*${NAME}\\s*\\(([0-9*\\s.\\-]{4,20})\\)`),
];

// "on 23/10/2026 17:22:20" (Gregorian date, Addis Ababa time)
const WHEN = /\bon\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/i;

export function parseSms(text, extraPatterns = []) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  if (!body) return { ok: false, reason: 'empty' };
  const built = parseTelebirr(body);
  if (built.ok) return built;
  for (const p of extraPatterns) {
    const r = parseWithPattern(body, p);
    if (r.ok) return r;
  }
  return built;
}

function parseTelebirr(body) {
  const received = RECEIVED.exec(body);
  if (!received) return { ok: false, reason: SENT.test(body) ? 'outgoing' : 'not_a_payment' };
  const sent = SENT.exec(body);
  if (sent && sent.index < received.index) return { ok: false, reason: 'outgoing' };

  const amount = findAmount(body);
  if (!amount) return { ok: false, reason: 'no_amount' };

  let txId = null;
  for (const re of TX_ID) {
    const m = body.match(re);
    if (m) { txId = m[1].toUpperCase(); break; }
  }
  // Without a transaction number we cannot stop the same SMS being counted twice.
  if (!txId) return { ok: false, reason: 'no_transaction_number' };

  let payer = null;
  let payerPhone = null;
  for (const re of PAYER) {
    const m = body.match(re);
    if (m) { payer = m[1].trim().replace(/[\s.,-]+$/, ''); payerPhone = m[2]?.trim() || null; break; }
  }
  const bank = /from\s+.*?\bbank\b/i.test(body) || /to\s+your\s+telebirr\s+account/i.test(body);

  return {
    ok: true,
    pattern: 'telebirr',
    amount,
    txId,
    payer,
    payerPhone,
    channel: bank ? 'bank-to-telebirr' : 'telebirr',
    sentAt: messageTime(body),
  };
}

function findAmount(body) {
  const m = body.match(AMOUNT_AFTER_VERB);
  if (m) return parseBirr(m.slice(1).find(Boolean));
  // Fallback: first currency amount that is not the balance.
  const balance = BALANCE.exec(body);
  for (const a of body.matchAll(ANY_AMOUNT)) {
    if (balance && a.index > balance.index && a.index - balance.index < 80) continue;
    const v = parseBirr(a.slice(1).find(Boolean));
    if (v) return v;
  }
  return null;
}

function messageTime(body) {
  const m = body.match(WHEN);
  if (!m) return null;
  const [, d, mo, y, h, mi, s = '0'] = m.map((x) => x && Number(x));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  // Addis Ababa is UTC+3 all year
  const t = Date.UTC(y, mo - 1, d, h - 3, mi, s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// ---------- optional extra patterns from data/sms-patterns.json ----------
// [{ "name": "...", "incoming": "regex", "amount": "regex with one group",
//    "txId": "regex with one group", "payer": "optional regex with one group" }]
export function loadPatterns(file = path.resolve('data/sms-patterns.json')) {
  if (!fs.existsSync(file)) return [];
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(list)) throw new Error('sms-patterns.json must be an array');
  return list;
}

function parseWithPattern(body, p) {
  if (!new RegExp(p.incoming, 'i').test(body)) return { ok: false };
  const am = body.match(new RegExp(p.amount, 'i'));
  const tx = body.match(new RegExp(p.txId, 'i'));
  if (!am || !tx) return { ok: false };
  const amount = parseBirr(am.slice(1).find(Boolean));
  if (!amount) return { ok: false };
  const payer = p.payer ? body.match(new RegExp(p.payer, 'i'))?.[1]?.trim() || null : null;
  return { ok: true, pattern: p.name || 'custom', amount, txId: tx[1].toUpperCase(), payer, payerPhone: null, channel: 'telebirr', sentAt: null };
}

// Telebirr's messages come from the short code 127. Numeric entries are compared by digits
// only, so "127", " 127 " and "+127" all match; text entries (e.g. "telebirr") must match exactly.
export function senderAllowed(from, allowed) {
  const f = String(from || '').trim();
  return allowed.some((a) => (/^\d+$/.test(a) ? f.replace(/[^\d]/g, '') === a && /^[+\s\d]+$/.test(f) : f.toLowerCase() === a.toLowerCase()));
}
