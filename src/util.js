import crypto from 'node:crypto';

// Ethiopia has no daylight saving: Addis Ababa is always UTC+3.
const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;

export function addisDay(date = new Date()) {
  return new Date(date.getTime() + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
}

export function addisTime(date = new Date()) {
  return new Date(date.getTime() + ADDIS_OFFSET_MS).toISOString().slice(11, 16);
}

export function nowIso(date = new Date()) {
  return date.toISOString();
}

export function birr(santim) {
  const v = santim / 100;
  return (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}

// Parse "45", "45.50", "1,150.00" (birr) into integer santim. Returns null if invalid.
export function parseBirr(text) {
  if (typeof text === 'number') text = String(text);
  if (typeof text !== 'string') return null;
  const clean = text.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function randomToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function checkPin(pin, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return safeEqual(test, hash);
}

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}
