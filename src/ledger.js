import { EventEmitter } from 'node:events';
import { tx } from './db.js';
import { addisDay, addisTime, birr, checkPin, hashPin, HttpError, nowIso, randomToken } from './util.js';

const SESSION_DAYS = 14;

export const DEFAULT_PRODUCTS = [
  { name_en: 'Bread', name_am: 'ዳቦ', price: 1000 },
  { name_en: 'Dabo kolo', name_am: 'ዳቦ ቆሎ', price: 2500 },
  { name_en: 'Tea', name_am: 'ሻይ', price: 1500 },
  { name_en: 'Macchiato', name_am: 'ማኪያቶ', price: 2000 },
  { name_en: 'Soft drink', name_am: 'ለስላሳ መጠጥ', price: 3000 },
  { name_en: 'Cake slice', name_am: 'ኬክ', price: 4000 },
];

export class Ledger extends EventEmitter {
  constructor(db, cfg, { clock = () => new Date() } = {}) {
    super();
    this.db = db;
    this.cfg = cfg;
    this.clock = clock;
  }

  now() { return this.clock(); }
  today() { return addisDay(this.now()); }

  q(sql) { return this.db.prepare(sql); }

  // ---------- audit log ----------
  log(type, { actor = null, orderId = null, paymentId = null, data = null } = {}) {
    const at = this.now();
    this.q('INSERT INTO events (at, day, actor, type, order_id, payment_id, data) VALUES (?,?,?,?,?,?,?)')
      .run(nowIso(at), addisDay(at), actor, type, orderId, paymentId, data ? JSON.stringify(data) : null);
  }

  notify(type, payload) {
    this.emit('change', { type, ...payload });
  }

  // ---------- setup ----------
  seed({ demo = false, ownerPin = '' } = {}) {
    const created = [];
    const staffCount = this.q('SELECT COUNT(*) AS n FROM staff').get().n;
    if (staffCount === 0) {
      if (demo) {
        for (const [name, role, pin] of [['Owner', 'owner', '9999'], ['Meron', 'cashier', '1111'], ['Dawit', 'cashier', '2222']]) {
          this.addStaff(name, role, pin);
          created.push({ name, role, pin });
        }
      } else {
        const pin = ownerPin || String(Math.floor(100000 + Math.random() * 900000));
        this.addStaff('Owner', 'owner', pin);
        created.push({ name: 'Owner', role: 'owner', pin, generated: !ownerPin });
      }
    }
    if (this.q('SELECT COUNT(*) AS n FROM products').get().n === 0) {
      DEFAULT_PRODUCTS.forEach((p, i) => this.addProduct({ ...p, sort: i }));
    }
    return created;
  }

  addStaff(name, role, pin) {
    if (!/^\d{4,8}$/.test(String(pin))) throw new HttpError(400, 'bad_pin', 'PIN must be 4-8 digits');
    for (const s of this.q('SELECT pin_hash FROM staff WHERE active = 1').all()) {
      if (checkPin(pin, s.pin_hash)) throw new HttpError(400, 'pin_taken', 'PIN already used by someone else');
    }
    const r = this.q('INSERT INTO staff (name, role, pin_hash) VALUES (?,?,?)').run(name, role, hashPin(pin));
    this.log('staff_added', { actor: 'system', data: { id: Number(r.lastInsertRowid), name, role } });
    return Number(r.lastInsertRowid);
  }

  addProduct({ name_en, name_am, price, sort = 0 }) {
    const r = this.q('INSERT INTO products (name_en, name_am, price, sort) VALUES (?,?,?,?)').run(name_en, name_am || name_en, price, sort);
    return Number(r.lastInsertRowid);
  }

  // ---------- auth ----------
  login(pin) {
    const staff = this.q('SELECT * FROM staff WHERE active = 1').all().find((s) => checkPin(pin, s.pin_hash));
    if (!staff) return null;
    const token = randomToken();
    const now = this.now();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);
    this.q('INSERT INTO sessions (token, staff_id, created_at, expires_at) VALUES (?,?,?,?)').run(token, staff.id, nowIso(now), nowIso(expires));
    this.log('login', { actor: staff.name, data: { staffId: staff.id } });
    return { token, staff: publicStaff(staff) };
  }

  staffForToken(token) {
    if (!token) return null;
    const row = this.q('SELECT s.*, x.expires_at FROM sessions x JOIN staff s ON s.id = x.staff_id WHERE x.token = ? AND s.active = 1').get(token);
    if (!row || row.expires_at < nowIso(this.now())) return null;
    return publicStaff(row);
  }

  logout(token) {
    this.q('DELETE FROM sessions WHERE token = ?').run(token);
  }

  // ---------- staff management (owner) ----------
  listStaff() {
    const lastLogin = this.q("SELECT MAX(at) AS at FROM events WHERE type = 'login' AND json_extract(data, '$.staffId') = ?");
    return this.q('SELECT id, name, role, active FROM staff ORDER BY active DESC, role DESC, name').all()
      .map((s) => ({ ...plain(s), active: !!s.active, lastLogin: lastLogin.get(s.id)?.at || null }));
  }

  checkNewPin(pin, exceptId = null) {
    const p = String(pin ?? '');
    if (!/^\d{4,8}$/.test(p)) throw new HttpError(400, 'bad_pin', 'PIN must be 4 to 8 digits');
    if (/^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) {
      throw new HttpError(400, 'weak_pin', 'PIN is too easy to guess (like 1111 or 1234). Choose another.');
    }
    for (const s of this.q('SELECT id, pin_hash FROM staff WHERE active = 1').all()) {
      if (s.id !== exceptId && checkPin(p, s.pin_hash)) throw new HttpError(409, 'pin_taken', 'Someone else already uses this PIN. Choose another.');
    }
    return p;
  }

  cleanName(name) {
    const n = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!n || n.length > 30) throw new HttpError(400, 'bad_name', 'Name is required (up to 30 characters)');
    return n;
  }

  createStaff(owner, { name, role, pin }) {
    const n = this.cleanName(name);
    if (!['cashier', 'owner'].includes(role)) throw new HttpError(400, 'bad_role', 'Role must be cashier or owner');
    if (this.q('SELECT id FROM staff WHERE active = 1 AND lower(name) = lower(?)').get(n)) throw new HttpError(409, 'duplicate_name', `"${n}" already exists`);
    const p = this.checkNewPin(pin);
    const r = this.q('INSERT INTO staff (name, role, pin_hash) VALUES (?,?,?)').run(n, role, hashPin(p));
    const id = Number(r.lastInsertRowid);
    this.log('staff_added', { actor: owner.name, data: { id, name: n, role } });
    this.notify('staff_changed', {});
    return this.listStaff().find((s) => s.id === id);
  }

  updateStaff(owner, id, { name, role, active, pin }) {
    const s = this.q('SELECT * FROM staff WHERE id = ?').get(Number(id));
    if (!s) throw new HttpError(404, 'not_found', 'Person not found');
    const next = {
      name: name === undefined ? s.name : this.cleanName(name),
      role: role === undefined ? s.role : role,
      active: active === undefined ? !!s.active : !!active,
    };
    if (!['cashier', 'owner'].includes(next.role)) throw new HttpError(400, 'bad_role', 'Role must be cashier or owner');
    if (s.id === owner.id && (!next.active || next.role !== 'owner')) throw new HttpError(409, 'self_lockout', 'You cannot disable yourself or remove your own owner role');
    const otherOwners = this.q("SELECT COUNT(*) n FROM staff WHERE role = 'owner' AND active = 1 AND id <> ?").get(s.id).n;
    if (s.role === 'owner' && s.active && (!next.active || next.role !== 'owner') && otherOwners === 0) {
      throw new HttpError(409, 'last_owner', 'There must always be at least one active owner');
    }
    if (next.active && this.q('SELECT id FROM staff WHERE active = 1 AND lower(name) = lower(?) AND id <> ?').get(next.name, s.id)) {
      throw new HttpError(409, 'duplicate_name', `"${next.name}" already exists`);
    }
    let pinHash = s.pin_hash;
    if (next.active && !s.active) {
      // Re-enabling needs a fresh PIN: their old one may have been given to someone else meanwhile.
      if (pin === undefined) throw new HttpError(400, 'pin_required', 'Set a new PIN to turn this person back on');
      pinHash = hashPin(this.checkNewPin(pin, s.id));
    }
    this.q('UPDATE staff SET name = ?, role = ?, active = ?, pin_hash = ? WHERE id = ?').run(next.name, next.role, next.active ? 1 : 0, pinHash, s.id);
    // Anyone disabled or whose role changed is logged out everywhere.
    if (!next.active || next.role !== s.role) this.q('DELETE FROM sessions WHERE staff_id = ?').run(s.id);
    const changes = {};
    for (const k of ['name', 'role', 'active']) {
      const before = k === 'active' ? !!s.active : s[k];
      if (before !== next[k]) changes[k] = [before, next[k]];
    }
    if (Object.keys(changes).length) {
      this.log('staff_changed', { actor: owner.name, data: { id: s.id, changes } });
      this.notify('staff_changed', {});
    }
    return this.listStaff().find((x) => x.id === s.id);
  }

  setPin(owner, id, pin, currentToken = null) {
    const s = this.q('SELECT * FROM staff WHERE id = ?').get(Number(id));
    if (!s) throw new HttpError(404, 'not_found', 'Person not found');
    const p = this.checkNewPin(pin, s.id);
    this.q('UPDATE staff SET pin_hash = ? WHERE id = ?').run(hashPin(p), s.id);
    // Log them out everywhere (but keep the owner's own current session when changing their own PIN).
    this.q('DELETE FROM sessions WHERE staff_id = ? AND token IS NOT ?').run(s.id, s.id === owner.id ? currentToken : null);
    this.log('pin_changed', { actor: owner.name, data: { id: s.id, name: s.name } });
    this.notify('staff_changed', {});
    return { ok: true };
  }

  // ---------- catalogue ----------
  products() {
    return this.q('SELECT id, name_en, name_am, price FROM products WHERE active = 1 ORDER BY sort, id').all().map(plain);
  }

  allProducts() {
    return this.q('SELECT id, name_en, name_am, price, active, sort FROM products ORDER BY sort, id').all()
      .map((p) => ({ ...plain(p), active: !!p.active }));
  }

  // Create (no id) or update a product. Past orders keep their own copy of name and price,
  // so editing never changes history. Every change is written to the audit log.
  saveProduct(staff, input) {
    const name_en = String(input.name_en ?? '').trim().replace(/\s+/g, ' ');
    const name_am = String(input.name_am ?? '').trim().replace(/\s+/g, ' ') || name_en;
    const price = input.price;
    if (!name_en || name_en.length > 40 || name_am.length > 40) throw new HttpError(400, 'bad_name', 'Name is required (up to 40 characters)');
    if (!Number.isInteger(price) || price < 1 || price > 100000000) throw new HttpError(400, 'bad_price', 'Price must be between 0.01 and 1,000,000 birr');
    const id = input.id === undefined || input.id === null ? null : Number(input.id);
    const clash = this.q('SELECT id FROM products WHERE active = 1 AND lower(name_en) = lower(?) AND id IS NOT ?').get(name_en, id);
    if (clash) throw new HttpError(409, 'duplicate_name', `"${name_en}" already exists`);

    if (id === null) {
      const sort = this.q('SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM products').get().s;
      const newId = this.addProduct({ name_en, name_am, price, sort });
      this.log('product_added', { actor: staff.name, data: { id: newId, name_en, name_am, price } });
      this.notify('products_changed', {});
      return this.allProducts().find((p) => p.id === newId);
    }
    const before = this.q('SELECT * FROM products WHERE id = ?').get(id);
    if (!before) throw new HttpError(404, 'not_found', 'Product not found');
    const active = input.active === undefined ? !!before.active : !!input.active;
    this.q('UPDATE products SET name_en = ?, name_am = ?, price = ?, active = ? WHERE id = ?').run(name_en, name_am, price, active ? 1 : 0, id);
    const changes = {};
    if (before.name_en !== name_en) changes.name_en = [before.name_en, name_en];
    if (before.name_am !== name_am) changes.name_am = [before.name_am, name_am];
    if (before.price !== price) changes.price = [before.price, price];
    if (!!before.active !== active) changes.active = [!!before.active, active];
    if (Object.keys(changes).length) {
      this.log('product_changed', { actor: staff.name, data: { id, changes } });
      this.notify('products_changed', {});
    }
    return this.allProducts().find((p) => p.id === id);
  }

  // ids: every product id in the new order (hidden ones included).
  reorderProducts(staff, ids) {
    const all = this.allProducts().map((p) => p.id);
    const list = Array.isArray(ids) ? ids.map(Number) : [];
    if (list.length !== all.length || new Set(list).size !== list.length || !list.every((id) => all.includes(id))) {
      throw new HttpError(400, 'bad_order', 'Send every product id exactly once');
    }
    tx(this.db, () => {
      const upd = this.q('UPDATE products SET sort = ? WHERE id = ?');
      list.forEach((id, i) => upd.run(i, id));
      this.log('products_reordered', { actor: staff.name, data: { ids: list } });
    });
    this.notify('products_changed', {});
    return this.allProducts();
  }

  // Prices always come from the database, never from the client.
  priceItems(items) {
    if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'no_items', 'Add at least one item');
    const merged = new Map();
    for (const it of items) {
      const id = Number(it?.productId);
      const qty = Number(it?.qty);
      if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 999) throw new HttpError(400, 'bad_item', 'Invalid item');
      merged.set(id, (merged.get(id) || 0) + qty);
    }
    const lines = [];
    for (const [id, qty] of merged) {
      const p = this.q('SELECT * FROM products WHERE id = ? AND active = 1').get(id);
      if (!p) throw new HttpError(400, 'unknown_product', 'An item in this order is not sold any more. Remove it and try again.');
      lines.push({ product_id: p.id, name_en: p.name_en, name_am: p.name_am, unit_price: p.price, qty });
    }
    const total = lines.reduce((s, l) => s + l.unit_price * l.qty, 0);
    return { lines, total };
  }

  // ---------- orders ----------
  createOrder({ cashier, items, method }) {
    if (!['digital', 'cash'].includes(method)) throw new HttpError(400, 'bad_method', 'method must be digital or cash');
    const { lines, total } = this.priceItems(items);
    const id = tx(this.db, () => {
      const id = this.insertOrder({ cashier, lines, total, status: method === 'cash' ? 'paid' : 'awaiting', method: method === 'cash' ? 'cash' : null });
      this.log(method === 'cash' ? 'order_paid_cash' : 'order_created', { actor: cashier.name, orderId: id, data: { total } });
      return id;
    });
    const order = this.getOrder(id);
    this.notify(method === 'cash' ? 'order_paid' : 'order_created', { order });
    return order;
  }

  insertOrder({ cashier, lines, total, status, method, paymentId = null }) {
    const now = this.now();
    const day = addisDay(now);
    const no = this.q('SELECT COALESCE(MAX(no), 0) + 1 AS n FROM orders WHERE day = ?').get(day).n;
    const closed = status === 'paid' ? nowIso(now) : null;
    const r = this.q(`INSERT INTO orders (day, no, cashier_id, created_at, total, status, method, payment_id, closed_at, closed_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(day, no, cashier.id, nowIso(now), total, status, method, paymentId, closed, closed ? cashier.id : null);
    const id = Number(r.lastInsertRowid);
    const ins = this.q('INSERT INTO order_items (order_id, product_id, name_en, name_am, unit_price, qty) VALUES (?,?,?,?,?,?)');
    for (const l of lines) ins.run(id, l.product_id, l.name_en, l.name_am, l.unit_price, l.qty);
    return id;
  }

  setCheckout(orderId, txRef, checkoutUrl) {
    this.q("UPDATE orders SET tx_ref = ?, checkout_url = ? WHERE id = ? AND status = 'awaiting'").run(txRef, checkoutUrl, orderId);
    this.log('checkout_started', { orderId, data: { tx_ref: txRef } });
    return this.getOrder(orderId);
  }

  getOrder(id) {
    const o = this.q(`SELECT o.*, s.name AS cashier_name FROM orders o JOIN staff s ON s.id = o.cashier_id WHERE o.id = ?`).get(id);
    if (!o) return null;
    const items = this.q('SELECT product_id, name_en, name_am, unit_price, qty FROM order_items WHERE order_id = ? ORDER BY id').all(id).map(plain);
    const payment = o.payment_id ? this.getPayment(o.payment_id) : null;
    return { ...plain(o), items, payment };
  }

  getPayment(id) {
    const p = this.q('SELECT id, day, source, trust, provider_ref, tx_ref, amount, currency, payer, channel, received_at, order_id, issue FROM payments WHERE id = ?').get(id);
    return p ? plain(p) : null;
  }

  requireOrder(id) {
    const o = this.getOrder(Number(id));
    if (!o) throw new HttpError(404, 'not_found', 'Order not found');
    return o;
  }

  markCash(orderId, actor) {
    const o = this.requireOrder(orderId);
    if (o.status !== 'awaiting') throw new HttpError(409, 'not_awaiting', `Order is ${o.status}`);
    this.q("UPDATE orders SET status = 'paid', method = 'cash', closed_at = ?, closed_by = ? WHERE id = ?").run(nowIso(this.now()), actor.id, o.id);
    this.log('order_paid_cash', { actor: actor.name, orderId: o.id, data: { total: o.total, was: 'awaiting_digital' } });
    const order = this.getOrder(o.id);
    this.notify('order_paid', { order });
    return order;
  }

  cancelOrder(orderId, actor, reason) {
    const why = String(reason || '').trim();
    if (!why) throw new HttpError(400, 'reason_required', 'A reason is required to cancel');
    const o = this.requireOrder(orderId);
    if (o.status !== 'awaiting') throw new HttpError(409, 'not_awaiting', `Order is ${o.status}`);
    this.q("UPDATE orders SET status = 'cancelled', cancel_reason = ?, closed_at = ?, closed_by = ? WHERE id = ?").run(why.slice(0, 200), nowIso(this.now()), actor.id, o.id);
    this.log('order_cancelled', { actor: actor.name, orderId: o.id, data: { reason: why, total: o.total } });
    const order = this.getOrder(o.id);
    this.notify('order_cancelled', { order });
    return order;
  }

  awaitingWithTxRef(sinceMin) {
    const since = nowIso(new Date(this.now().getTime() - sinceMin * 60000));
    return this.q("SELECT id, tx_ref, total FROM orders WHERE status = 'awaiting' AND tx_ref IS NOT NULL AND created_at >= ?").all(since).map(plain);
  }

  // ---------- payments ----------
  /**
   * Record a payment that a trusted source reported (Chapa verify API, or a Telebirr SMS).
   * Idempotent: the same provider reference is stored once. Then tries to match it to an order.
   */
  recordPayment(p) {
    const at = p.received_at ? new Date(p.received_at) : this.now();
    const result = tx(this.db, () => {
      const existing = this.q('SELECT id FROM payments WHERE source = ? AND provider_ref = ?').get(p.source, p.provider_ref);
      if (existing) return { paymentId: existing.id, duplicate: true };
      const r = this.q(`INSERT INTO payments (day, source, trust, provider_ref, tx_ref, amount, currency, payer, channel, received_at, raw)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(addisDay(at), p.source, p.trust, p.provider_ref, p.tx_ref || null, p.amount,
        p.currency || 'ETB', p.payer || null, p.channel || null, nowIso(at), p.raw ? JSON.stringify(p.raw).slice(0, 8000) : null);
      const paymentId = Number(r.lastInsertRowid);
      this.log('payment_received', { actor: p.source, paymentId, data: { amount: p.amount, provider_ref: p.provider_ref, tx_ref: p.tx_ref || null, trust: p.trust } });
      const outcome = this.matchPayment(paymentId);
      return { paymentId, duplicate: false, outcome };
    });
    const payment = this.getPayment(result.paymentId);
    const order = payment.order_id ? this.getOrder(payment.order_id) : null;
    if (!result.duplicate) {
      if (order && result.outcome?.matched) this.notify('order_paid', { order, payment });
      else this.notify('payment_unmatched', { payment });
    }
    return { payment, order, duplicate: result.duplicate, outcome: result.outcome || null };
  }

  // Called inside a transaction.
  matchPayment(paymentId) {
    const p = this.q('SELECT * FROM payments WHERE id = ?').get(paymentId);
    let order = null;
    let how = null;
    if (p.tx_ref) {
      order = this.q('SELECT * FROM orders WHERE tx_ref = ?').get(p.tx_ref);
      how = 'tx_ref';
      if (!order) return this.flag(p, 'unknown_tx_ref');
    } else {
      // No reference (e.g. Telebirr SMS to a personal number): same amount, oldest waiting order in the time window.
      const from = nowIso(new Date(new Date(p.received_at).getTime() - this.cfg.sms.matchWindowMin * 60000));
      const to = nowIso(new Date(new Date(p.received_at).getTime() + 2 * 60000));
      const candidates = this.q(`SELECT * FROM orders WHERE status = 'awaiting' AND total = ? AND created_at BETWEEN ? AND ?
        ORDER BY created_at ASC`).all(p.amount, from, to);
      if (candidates.length === 0) return { matched: false, reason: 'no_candidate' };
      order = candidates[0];
      how = candidates.length > 1 ? 'amount_time_oldest_of_' + candidates.length : 'amount_time';
    }
    if (order.status === 'cancelled') return this.flag(p, 'paid_after_cancel', order.id);
    if (order.status === 'paid') return this.flag(p, 'order_already_paid', order.id);
    if (p.currency !== 'ETB') return this.flag(p, 'wrong_currency', order.id);
    if (p.amount < order.total) return this.flag(p, 'underpaid', order.id);
    const now = nowIso(this.now());
    this.q('UPDATE payments SET order_id = ?, issue = ? WHERE id = ?').run(order.id, p.amount > order.total ? 'overpaid' : null, p.id);
    this.q("UPDATE orders SET status = 'paid', method = 'digital', payment_id = ?, closed_at = ? WHERE id = ?").run(p.id, now, order.id);
    this.log('order_paid_digital', { actor: p.source, orderId: order.id, paymentId: p.id, data: { how, amount: p.amount, total: order.total } });
    return { matched: true, orderId: order.id, how };
  }

  flag(p, issue, orderId = null) {
    this.q('UPDATE payments SET issue = ? WHERE id = ?').run(orderId ? `${issue}:${orderId}` : issue, p.id);
    this.log('payment_flagged', { actor: p.source, paymentId: p.id, orderId, data: { issue } });
    return { matched: false, reason: issue, orderId };
  }

  // "Pay first, add items after": the cashier tags an unmatched payment with what was sold.
  tagPayment(paymentId, cashier, items) {
    const p = this.getPayment(Number(paymentId));
    if (!p) throw new HttpError(404, 'not_found', 'Payment not found');
    if (p.order_id) throw new HttpError(409, 'already_linked', 'Payment already belongs to an order');
    if (p.issue && !['unknown_tx_ref'].includes(p.issue.split(':')[0])) throw new HttpError(409, 'flagged', 'This payment needs the owner to review it');
    const { lines, total } = this.priceItems(items);
    if (total !== p.amount) throw new HttpError(400, 'amount_mismatch', `Items total ${birr(total)} birr but payment is ${birr(p.amount)} birr`);
    const id = tx(this.db, () => {
      const id = this.insertOrder({ cashier, lines, total, status: 'paid', method: 'digital', paymentId: p.id });
      this.q('UPDATE payments SET order_id = ?, issue = NULL WHERE id = ?').run(id, p.id);
      this.log('payment_tagged', { actor: cashier.name, orderId: id, paymentId: p.id, data: { total } });
      return id;
    });
    const order = this.getOrder(id);
    this.notify('order_paid', { order, payment: this.getPayment(p.id) });
    return order;
  }

  unmatchedPayments(day = this.today()) {
    return this.q('SELECT id FROM payments WHERE day = ? AND order_id IS NULL ORDER BY received_at DESC').all(day).map((r) => this.getPayment(r.id));
  }

  recentOrders(day = this.today(), limit = 20) {
    return this.q('SELECT id FROM orders WHERE day = ? ORDER BY id DESC LIMIT ?').all(day, limit).map((r) => this.getOrder(r.id));
  }

  // ---------- closing ----------
  addCashCount(amount, staff, day = this.today()) {
    if (!Number.isInteger(amount) || amount < 0) throw new HttpError(400, 'bad_amount', 'Invalid amount');
    this.q('INSERT INTO cash_counts (day, amount, counted_by, at) VALUES (?,?,?,?)').run(day, amount, staff.id, nowIso(this.now()));
    this.log('cash_counted', { actor: staff.name, data: { day, amount } });
    this.notify('cash_counted', { day });
  }

  review(issueKey, staff, note = '', day = this.today()) {
    this.q('INSERT INTO reviews (day, issue_key, reviewed_by, note, at) VALUES (?,?,?,?,?)').run(day, String(issueKey).slice(0, 80), staff.id, String(note || '').slice(0, 200) || null, nowIso(this.now()));
    this.log('issue_reviewed', { actor: staff.name, data: { day, issueKey, note } });
    this.notify('reviewed', { day });
  }

  summary(day = this.today()) {
    const one = (sql, ...a) => this.q(sql).get(...a);
    const paid = one("SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE day = ? AND status = 'paid'", day);
    const cash = one("SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE day = ? AND status = 'paid' AND method = 'cash'", day);
    const digital = one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE day = ?', day);
    const matched = one('SELECT COUNT(*) n, COALESCE(SUM(amount),0) s FROM payments WHERE day = ? AND order_id IS NOT NULL', day);
    const smsOnly = one("SELECT COUNT(*) n FROM payments WHERE day = ? AND trust = 'sms'", day);
    const count = this.q('SELECT amount, at FROM cash_counts WHERE day = ? ORDER BY id DESC LIMIT 1').get(day);

    const topItems = this.q(`SELECT i.name_en, i.name_am, SUM(i.qty) qty, SUM(i.qty * i.unit_price) amount
      FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.day = ? AND o.status = 'paid'
      GROUP BY COALESCE(i.product_id, i.name_en) ORDER BY qty DESC LIMIT 8`).all(day).map(plain);

    const byCashier = this.q(`SELECT s.name, SUM(o.status = 'paid') orders, COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.total END),0) amount,
      SUM(o.status = 'cancelled') cancelled, SUM(o.status = 'paid' AND o.method = 'cash') cash_orders
      FROM orders o JOIN staff s ON s.id = o.cashier_id WHERE o.day = ? GROUP BY s.id ORDER BY amount DESC`).all(day).map(plain);

    const issues = this.issues(day, cash.s, count);
    return {
      day,
      business: this.cfg.businessName,
      generatedAt: nowIso(this.now()),
      received: digital.s + cash.s,
      orders: paid.n,
      sales: paid.s,
      digital: { amount: digital.s, count: digital.n, matched: matched.s, matchedCount: matched.n, unmatched: digital.s - matched.s, smsOnlyCount: smsOnly.n },
      cash: { entered: cash.s, count: cash.n, counted: count ? count.amount : null, countedAt: count ? count.at : null, diff: count ? count.amount - cash.s : null },
      topItems,
      byCashier,
      issues,
      openIssues: issues.filter((i) => !i.reviewed).length,
    };
  }

  issues(day, cashEntered, count) {
    const reviewed = new Set(this.q('SELECT issue_key FROM reviews WHERE day = ?').all(day).map((r) => r.issue_key));
    const out = [];
    const add = (key, kind, data) => out.push({ key, kind, reviewed: reviewed.has(key), ...data });
    for (const o of this.q("SELECT o.*, s.name cashier FROM orders o JOIN staff s ON s.id = o.cashier_id WHERE o.day = ? AND o.status = 'cancelled'").all(day)) {
      add(`cancel:${o.id}`, 'cancelled', { orderNo: o.no, amount: o.total, cashier: o.cashier, reason: o.cancel_reason, at: o.closed_at });
    }
    const cutoff = nowIso(new Date(this.now().getTime() - this.cfg.unpaidAfterMin * 60000));
    for (const o of this.q("SELECT o.*, s.name cashier FROM orders o JOIN staff s ON s.id = o.cashier_id WHERE o.day = ? AND o.status = 'awaiting' AND o.created_at < ?").all(day, cutoff)) {
      add(`unpaid:${o.id}`, 'unpaid', { orderNo: o.no, amount: o.total, cashier: o.cashier, at: o.created_at, orderId: o.id });
    }
    for (const p of this.q('SELECT * FROM payments WHERE day = ? AND (order_id IS NULL OR issue IS NOT NULL)').all(day)) {
      const [issue, orderId] = (p.issue || (p.order_id ? '' : 'untagged')).split(':');
      if (!issue) continue;
      const orderNo = orderId ? this.q('SELECT no FROM orders WHERE id = ?').get(Number(orderId))?.no : null;
      add(`payment:${p.id}`, issue, { amount: p.amount, payer: p.payer, ref: p.provider_ref, at: p.received_at, orderNo, trust: p.trust, paymentId: p.id });
    }
    if (count && count.amount !== cashEntered) {
      add(`cash:${day}:${count.at}`, 'cash_diff', { amount: count.amount - cashEntered, entered: cashEntered, counted: count.amount });
    }
    return out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  }

  reportText(day = this.today(), lang = 'en') {
    const s = this.summary(day);
    const L = REPORT_TEXT[lang] || REPORT_TEXT.en;
    const lines = [
      `${s.business} — ${day}`,
      `${L.total}: ${birr(s.received)} ${L.birr}`,
      `  ${L.digital} ✓ ${birr(s.digital.amount)} (${s.digital.count})`,
      `  ${L.cash} ${birr(s.cash.entered)} (${s.cash.count})`,
      `${L.orders}: ${s.orders}` + (s.topItems[0] ? ` · ${L.top}: ${lang === 'am' ? s.topItems[0].name_am : s.topItems[0].name_en} (${s.topItems[0].qty})` : ''),
    ];
    if (s.cash.counted !== null) lines.push(`${L.counted}: ${birr(s.cash.counted)} (${s.cash.diff >= 0 ? '+' : '−'}${birr(Math.abs(s.cash.diff))})`);
    const open = s.issues.filter((i) => !i.reviewed);
    if (open.length) {
      const counts = {};
      for (const i of open) counts[i.kind] = (counts[i.kind] || 0) + 1;
      lines.push(`⚠ ${L.toReview}: ${open.length}`);
      lines.push('  ' + Object.entries(counts).map(([k, n]) => `${n} ${L.kinds[k] || k}`).join(' · '));
    } else {
      lines.push(`✓ ${L.allClear}`);
    }
    return lines.join('\n');
  }
}

const REPORT_TEXT = {
  en: {
    total: 'Total received', birr: 'birr', digital: 'Digital', cash: 'Cash', orders: 'Orders', top: 'Top', counted: 'Cash counted',
    toReview: 'To review', allClear: 'Everything reviewed',
    kinds: { cancelled: 'cancelled', unpaid: 'unpaid', untagged: 'untagged payment', cash_diff: 'cash difference', underpaid: 'underpaid', paid_after_cancel: 'paid after cancel', order_already_paid: 'double payment', unknown_tx_ref: 'unknown reference', wrong_currency: 'wrong currency', overpaid: 'overpaid' },
  },
  am: {
    total: 'ጠቅላላ የገባ', birr: 'ብር', digital: 'ዲጂታል', cash: 'ጥሬ ገንዘብ', orders: 'ትዕዛዞች', top: 'ቀዳሚ', counted: 'የተቆጠረ ጥሬ',
    toReview: 'የሚታዩ ጉዳዮች', allClear: 'ሁሉም ታይቷል',
    kinds: { cancelled: 'የተሰረዘ', unpaid: 'ያልተከፈለ', untagged: 'ዕቃ ያልተያያዘለት ክፍያ', cash_diff: 'የጥሬ ገንዘብ ልዩነት', underpaid: 'ያነሰ ክፍያ', paid_after_cancel: 'ከስረዛ በኋላ የተከፈለ', order_already_paid: 'ድርብ ክፍያ', unknown_tx_ref: 'ያልታወቀ ማጣቀሻ', wrong_currency: 'የተሳሳተ ምንዛሬ', overpaid: 'የበለጠ ክፍያ' },
  },
};

function plain(row) {
  // node:sqlite returns null-prototype objects; normalise to plain objects
  return row ? { ...row } : row;
}

function publicStaff(s) {
  return { id: s.id, name: s.name, role: s.role };
}

export { addisTime };
