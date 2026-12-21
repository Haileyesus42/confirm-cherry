import fs from 'node:fs';
import path from 'node:path';
import { parseBirr } from './util.js';

// Parser for incoming-money SMS from Telebirr, forwarded by an SMS-forwarder app on the
// kiosk owner's Android phone. The real message wording must be confirmed with real samples:
// put patterns in data/sms-patterns.json to override these defaults without code changes.
//
// A pattern set needs:
//   incoming: regex that must match for the SMS to count as money RECEIVED (not sent)
//   amount:   regex with one group capturing the amount
//   txId:     regex with one group capturing the transaction number
//   payer:    optional regex with one group capturing the sender's name
export const DEFAULT_PATTERNS = [
  {
    name: 'generic-english',
    incoming: '(you have received|received\\s+(?:ETB|Birr)|has been credited|credited to your)',
    amount: '(?:ETB|Birr)\\s*([\\d,]+(?:\\.\\d{1,2})?)|([\\d,]+(?:\\.\\d{1,2})?)\\s*(?:ETB|Birr)',
    txId: '(?:transaction\\s*(?:number|no\\.?|id)|trans(?:action)?\\s*ref(?:erence)?|txn\\s*id)\\s*(?:is|:)?\\s*([A-Z0-9]{8,14})',
    payer: 'from\\s+([A-Za-z][A-Za-z .\']{1,40}?)\\s*(?:\\(|\\d|,|\\.|on\\b)',
  },
  {
    name: 'generic-amharic',
    incoming: '(ተቀብለዋል|ገቢ ተደርጓል)',
    amount: '([\\d,]+(?:\\.\\d{1,2})?)\\s*ብር',
    txId: '(?:ቁጥር|ID)\\s*[:፡]?\\s*([A-Z0-9]{8,14})',
    payer: 'ከ\\s*([^\\s(0-9][^(0-9]{1,40}?)\\s*(?:\\(|\\d)',
  },
];

export function loadPatterns(file = path.resolve('data/sms-patterns.json')) {
  if (!fs.existsSync(file)) return DEFAULT_PATTERNS;
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(list) || list.length === 0) throw new Error('sms-patterns.json must be a non-empty array');
  return list;
}

export function parseSms(text, patterns = DEFAULT_PATTERNS) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  for (const p of patterns) {
    if (!new RegExp(p.incoming, 'i').test(body)) continue;
    const am = body.match(new RegExp(p.amount, 'i'));
    const tx = body.match(new RegExp(p.txId, 'i'));
    if (!am || !tx) continue;
    const amount = parseBirr(am.slice(1).find(Boolean));
    if (!amount) continue;
    const payerMatch = p.payer ? body.match(new RegExp(p.payer, 'i')) : null;
    return {
      ok: true,
      pattern: p.name,
      amount,
      txId: tx[1].toUpperCase(),
      payer: payerMatch ? payerMatch[1].trim() : null,
    };
  }
  return { ok: false };
}

export function senderAllowed(from, allowed) {
  const f = String(from || '').trim().toLowerCase();
  return allowed.some((a) => a.toLowerCase() === f);
}
