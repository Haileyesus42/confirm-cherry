import { hmacHex, normaliseVerify } from './chapa.js';
import { randomToken } from '../util.js';

// A stand-in for Chapa so the whole flow can be tried without an account:
// the "checkout page" lets you press Pay, then this mock sends a signed webhook
// to the server exactly the way Chapa would, and answers the verify API.
export class MockGateway {
  constructor(cfg, { localUrl } = {}) {
    this.name = 'mock';
    this.cfg = cfg;
    this.localUrl = localUrl; // function returning http://127.0.0.1:<port>
    this.store = new Map();
  }

  async initialize({ txRef, amount, orderNo }) {
    this.store.set(txRef, { tx_ref: txRef, amount: (amount / 100).toFixed(2), currency: 'ETB', status: 'pending', orderNo });
    return { checkoutUrl: `${this.cfg.publicUrl}/mock-chapa/checkout/${encodeURIComponent(txRef)}` };
  }

  async verify(txRef) {
    const t = this.store.get(txRef);
    if (!t) return { paid: false, status: 'unknown' };
    return normaliseVerify(t, txRef);
  }

  // Simulate the customer paying. Returns after the webhook is scheduled.
  pay(txRef, { firstName = 'Abebe', lastName = 'K.', method = 'telebirr', amountOverride = null, sendWebhook = true } = {}) {
    const t = this.store.get(txRef);
    if (!t) return false;
    if (t.status !== 'success') {
      Object.assign(t, { status: 'success', reference: 'MCK' + randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, 'X'), first_name: firstName, last_name: lastName, method });
      if (amountOverride) t.amount = amountOverride;
    }
    if (sendWebhook) setTimeout(() => this.sendWebhook(t).catch(() => {}), this.cfg.mock.webhookDelayMs);
    return true;
  }

  async sendWebhook(t) {
    const body = JSON.stringify({ event: 'charge.success', tx_ref: t.tx_ref, reference: t.reference, status: 'success', amount: t.amount, currency: 'ETB' });
    const secret = this.cfg.mock.webhookSecret;
    await fetch(`${this.localUrl()}/webhooks/chapa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Chapa-Signature': hmacHex(secret, secret), 'x-chapa-signature': hmacHex(secret, body) },
      body,
    });
  }

  checkoutPage(txRef) {
    const t = this.store.get(txRef);
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const body = !t ? '<p>Unknown payment.</p>' : t.status === 'success'
      ? `<h1>Paid ✓</h1><p>${esc(t.amount)} ETB · ${esc(t.reference)}</p><p>You can close this page.</p>`
      : `<h1>${esc(t.amount)} ETB</h1><p>Order ${esc(t.orderNo)}</p>
         <form method="post" action="/mock-chapa/checkout/${encodeURIComponent(txRef)}/pay"><button>Pay with telebirr (test)</button></form>`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Test checkout</title><style>body{font-family:system-ui,sans-serif;max-width:420px;margin:40px auto;padding:0 20px;text-align:center;color:#15211B}
.tag{display:inline-block;background:#FFF1E0;color:#8A3F06;padding:4px 10px;border-radius:999px;font-size:13px;font-weight:600}
button{width:100%;height:56px;border:0;border-radius:14px;background:#0E7A4F;color:#fff;font-size:17px;font-weight:700;cursor:pointer}</style></head>
<body><span class="tag">TEST MODE — not real money</span>${body}</body></html>`;
  }
}
