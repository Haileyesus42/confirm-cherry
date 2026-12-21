import { randomToken, HttpError } from './util.js';

// Connects orders to the payment gateway and confirms payments.
// Two independent paths confirm a payment, whichever is first wins:
//   1. Chapa's webhook (or callback) arrives -> we ask the verify API
//   2. A poller asks the verify API every couple of seconds while an order waits
export class PaymentService {
  constructor(ledger, gateway, cfg, { logger = console } = {}) {
    this.ledger = ledger;
    this.gateway = gateway; // null when cfg.gateway === 'none'
    this.cfg = cfg;
    this.logger = logger;
    this.inflight = new Map();
    this.lastPoll = new Map();
    this.timer = null;
  }

  async startCharge(order) {
    if (order.status !== 'awaiting') throw new HttpError(409, 'not_awaiting', `Order is ${order.status}`);
    if (!this.gateway) {
      return { ...order, staticPay: this.cfg.staticPay };
    }
    const txRef = `KP-${order.day.replace(/-/g, '')}-${order.no}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x')}`;
    try {
      const { checkoutUrl } = await this.gateway.initialize({ txRef, amount: order.total, orderNo: `#${order.no}` });
      return this.ledger.setCheckout(order.id, txRef, checkoutUrl);
    } catch (err) {
      this.ledger.log('checkout_failed', { orderId: order.id, data: { error: String(err.message).slice(0, 300) } });
      throw new HttpError(502, 'gateway_error', err.message);
    }
  }

  // Ask the gateway whether txRef is paid; record it if so. Safe to call many times.
  confirm(txRef, via) {
    if (!this.gateway || !txRef) return Promise.resolve(null);
    if (this.inflight.has(txRef)) return this.inflight.get(txRef);
    const p = (async () => {
      const v = await this.gateway.verify(txRef);
      if (!v.paid) return null;
      const result = this.ledger.recordPayment({
        source: this.gateway.name,
        trust: 'api',
        provider_ref: v.reference || txRef,
        tx_ref: txRef,
        amount: v.amount,
        currency: v.currency,
        payer: v.payer,
        channel: v.channel,
        raw: { via, verify: v.raw },
      });
      return result;
    })().catch((err) => {
      this.logger.error?.(`[payments] verify ${txRef} failed: ${err.message}`);
      return null;
    }).finally(() => this.inflight.delete(txRef));
    this.inflight.set(txRef, p);
    return p;
  }

  async pollOnce() {
    if (!this.gateway) return;
    const now = Date.now();
    const waiting = this.ledger.awaitingWithTxRef(this.cfg.pollForMin);
    await Promise.all(waiting.map((o) => {
      if (now - (this.lastPoll.get(o.tx_ref) || 0) < this.cfg.pollMs) return null;
      this.lastPoll.set(o.tx_ref, now);
      return this.confirm(o.tx_ref, 'poll');
    }));
    for (const key of this.lastPoll.keys()) if (!waiting.find((o) => o.tx_ref === key)) this.lastPoll.delete(key);
  }

  startPolling() {
    if (!this.gateway || this.timer) return;
    let running = false;
    this.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try { await this.pollOnce(); } finally { running = false; }
    }, Math.max(500, Math.floor(this.cfg.pollMs / 2)));
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}
