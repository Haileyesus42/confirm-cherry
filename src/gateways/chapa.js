import crypto from 'node:crypto';
import { parseBirr, safeEqual } from '../util.js';

// Chapa API, as used by Chapa's own open-source tools (chapa-cli, WooCommerce plugin):
//   POST {base}/transaction/initialize   -> { status: 'success', data: { checkout_url } }
//   GET  {base}/transaction/verify/:tx_ref -> { status: 'success', data: { status, amount, currency, reference, tx_ref, ... } }
// Webhook signatures (from chapa-cli's webhook verifier):
//   Chapa-Signature   = HMAC-SHA256(key = secret, message = secret), hex
//   x-chapa-signature = HMAC-SHA256(key = secret, message = payload), hex
// Whatever the webhook says, a payment only counts after the verify API confirms it.
export class ChapaGateway {
  constructor(cfg, { fetchImpl = globalThis.fetch } = {}) {
    this.name = 'chapa';
    this.cfg = cfg;
    this.fetch = fetchImpl;
  }

  headers() {
    return { Authorization: `Bearer ${this.cfg.chapa.secretKey}`, 'Content-Type': 'application/json' };
  }

  async initialize({ txRef, amount, orderNo }) {
    const body = {
      amount: (amount / 100).toFixed(2),
      currency: 'ETB',
      tx_ref: txRef,
      callback_url: `${this.cfg.publicUrl}/chapa/callback`,
      return_url: `${this.cfg.publicUrl}/pay/done?tx_ref=${encodeURIComponent(txRef)}`,
      customization: {
        // Chapa limits the title length; keep it short and plain.
        title: 'Kiosk payment',
        description: `Order ${orderNo}`,
      },
    };
    if (this.cfg.chapa.placeholderEmail) body.email = this.cfg.chapa.placeholderEmail;
    const res = await this.fetch(`${this.cfg.chapa.apiBase}/transaction/initialize`, {
      method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    const url = json?.data?.checkout_url;
    if (!res.ok || json.status !== 'success' || !url) {
      const msg = typeof json.message === 'string' ? json.message : JSON.stringify(json.message || json).slice(0, 300);
      throw new Error(`Chapa initialize failed (${res.status}): ${msg}`);
    }
    return { checkoutUrl: url };
  }

  // Cheap call that needs a valid key: used at startup so a wrong key is noticed at once,
  // not after customers have paid and nothing gets confirmed.
  async checkKey() {
    const res = await this.fetch(`${this.cfg.chapa.apiBase}/banks`, { headers: this.headers(), signal: AbortSignal.timeout(15000) });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, message: typeof json.message === 'string' ? json.message : '' };
  }

  async verify(txRef) {
    const res = await this.fetch(`${this.cfg.chapa.apiBase}/transaction/verify/${encodeURIComponent(txRef)}`, {
      headers: this.headers(), signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.status !== 'success' || !json.data) return { paid: false, status: 'unknown', httpStatus: res.status };
    return normaliseVerify(json.data, txRef);
  }
}

export function normaliseVerify(d, txRef) {
  const amount = d.amount === undefined || d.amount === null ? null : parseBirr(Number(d.amount).toFixed(2));
  const name = [d.first_name, d.last_name].filter(Boolean).join(' ').trim();
  return {
    paid: String(d.status).toLowerCase() === 'success' && amount !== null && String(d.tx_ref || txRef) === txRef,
    status: String(d.status || 'unknown').toLowerCase(),
    amount,
    currency: d.currency || 'ETB',
    reference: d.reference || d.ref_id || d.chapa_reference || null,
    txRef: d.tx_ref || txRef,
    payer: name || d.mobile || d.phone_number || null,
    channel: d.method || d.payment_method || d.channel || d.type || null,
    raw: d,
  };
}

export function hmacHex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function verifyWebhookSignature(rawBody, headers, secret) {
  if (!secret) return false;
  const x = headers['x-chapa-signature'];
  const c = headers['chapa-signature'];
  const bodySig = hmacHex(secret, rawBody);
  if (x && safeEqual(String(x).toLowerCase(), bodySig)) return true;
  if (c && (safeEqual(String(c).toLowerCase(), hmacHex(secret, secret)) || safeEqual(String(c).toLowerCase(), bodySig))) return true;
  return false;
}
