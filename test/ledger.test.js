import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Ledger } from '../src/ledger.js';
import { readConfig } from '../src/config.js';

function setup(start = '2026-12-21T09:00:00Z') {
  const cfg = readConfig({ DEMO: '1', GATEWAY: 'mock', DB_FILE: ':memory:' });
  let now = new Date(start);
  const ledger = new Ledger(openDb(':memory:'), cfg, { clock: () => now });
  ledger.seed({ demo: true });
  const meron = ledger.login('1111').staff;
  const owner = ledger.login('9999').staff;
  return { ledger, meron, owner, advance: (min) => { now = new Date(now.getTime() + min * 60000); }, at: () => now };
}

const BREAD = 1; // 10 birr
const TEA = 3; // 15 birr

test('prices come from the database, not the client', () => {
  const { ledger, meron } = setup();
  const o = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 2, price: 1 }, { productId: TEA, qty: 1 }], method: 'digital' });
  assert.equal(o.total, 3500);
  assert.equal(o.status, 'awaiting');
  assert.equal(o.no, 1);
  assert.throws(() => ledger.createOrder({ cashier: meron, items: [{ productId: 999, qty: 1 }], method: 'cash' }), /not sold any more/);
  assert.throws(() => ledger.createOrder({ cashier: meron, items: [], method: 'cash' }), /at least one/);
});

test('verified payment with tx_ref marks the order paid, once', () => {
  const { ledger, meron } = setup();
  const o = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 2 }], method: 'digital' });
  ledger.setCheckout(o.id, 'TX1', 'https://checkout/TX1');
  const r = ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'REF1', tx_ref: 'TX1', amount: 2000, payer: 'Abebe' });
  assert.equal(r.order.status, 'paid');
  assert.equal(r.order.method, 'digital');
  assert.equal(r.order.payment.payer, 'Abebe');
  const again = ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'REF1', tx_ref: 'TX1', amount: 2000 });
  assert.equal(again.duplicate, true);
  assert.equal(ledger.summary().digital.count, 1);
});

test('underpaid, paid-after-cancel and double payments are flagged, not accepted', () => {
  const { ledger, meron, owner } = setup();
  const a = ledger.createOrder({ cashier: meron, items: [{ productId: TEA, qty: 2 }], method: 'digital' });
  ledger.setCheckout(a.id, 'TXA', 'u');
  const under = ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'R-A', tx_ref: 'TXA', amount: 1000 });
  assert.equal(under.order, null);
  assert.equal(ledger.getOrder(a.id).status, 'awaiting');

  const b = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'digital' });
  ledger.setCheckout(b.id, 'TXB', 'u');
  ledger.cancelOrder(b.id, meron, 'customer left');
  ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'R-B', tx_ref: 'TXB', amount: 1000 });

  const c = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'digital' });
  ledger.setCheckout(c.id, 'TXC', 'u');
  ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'R-C1', tx_ref: 'TXC', amount: 1000 });
  ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'R-C2', tx_ref: 'TXC', amount: 1000 });

  const kinds = ledger.summary().issues.map((i) => i.kind).sort();
  assert.deepEqual(kinds, ['cancelled', 'order_already_paid', 'paid_after_cancel', 'underpaid']);
  ledger.review(ledger.summary().issues[0].key, owner);
  assert.equal(ledger.summary().openIssues, 3);
});

test('SMS payment (no reference) matches the oldest waiting order with the same amount in the window', () => {
  const { ledger, meron, advance, at } = setup();
  const first = ledger.createOrder({ cashier: meron, items: [{ productId: TEA, qty: 1 }], method: 'digital' });
  advance(1);
  const second = ledger.createOrder({ cashier: meron, items: [{ productId: TEA, qty: 1 }], method: 'digital' });
  advance(1);
  const r1 = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'SMS1', amount: 1500, received_at: at().toISOString() });
  assert.equal(r1.order.id, first.id);
  const r2 = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'SMS2', amount: 1500, received_at: at().toISOString() });
  assert.equal(r2.order.id, second.id);
  // nothing waiting for 30 birr -> stays as a payment with no items
  const r3 = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'SMS3', amount: 3000, received_at: at().toISOString() });
  assert.equal(r3.order, null);
  assert.equal(ledger.summary().issues[0].kind, 'untagged');
  // too old orders are not matched
  const old = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'digital' });
  advance(30);
  const late = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'SMS4', amount: 1000, received_at: at().toISOString() });
  assert.equal(late.order, null);
  assert.equal(ledger.getOrder(old.id).status, 'awaiting');
});

test('pay first, tag items after: totals must match exactly', () => {
  const { ledger, meron } = setup();
  const { payment } = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'P1', amount: 3500 });
  assert.throws(() => ledger.tagPayment(payment.id, meron, [{ productId: BREAD, qty: 1 }]), /amount|payment is/);
  const order = ledger.tagPayment(payment.id, meron, [{ productId: BREAD, qty: 2 }, { productId: TEA, qty: 1 }]);
  assert.equal(order.status, 'paid');
  assert.equal(order.payment.id, payment.id);
  assert.throws(() => ledger.tagPayment(payment.id, meron, [{ productId: BREAD, qty: 2 }, { productId: TEA, qty: 1 }]), /already/);
  assert.equal(ledger.summary().issues.length, 0);
});

test('the audit trail cannot be rewritten', () => {
  const { ledger, meron } = setup();
  const o = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'cash' });
  const db = ledger.db;
  assert.throws(() => db.exec('DELETE FROM events'), /append-only/);
  assert.throws(() => db.exec('UPDATE events SET type = \'x\''), /append-only/);
  assert.throws(() => db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(o.id), /closed/);
  assert.throws(() => db.prepare('DELETE FROM orders WHERE id = ?').run(o.id), /cannot be deleted/);
  assert.throws(() => db.exec('UPDATE order_items SET qty = 5'), /cannot change/);
  const p = ledger.recordPayment({ source: 'sms', trust: 'sms', provider_ref: 'Z', amount: 1000 }).payment;
  assert.throws(() => db.exec('DELETE FROM payments'), /cannot be deleted/);
  assert.throws(() => db.prepare('UPDATE payments SET amount = 1 WHERE id = ?').run(p.id), /cannot change/);
});

test('cancel needs a reason; summary, cash difference and report add up', () => {
  const { ledger, meron, owner, advance } = setup();
  const a = ledger.createOrder({ cashier: meron, items: [{ productId: TEA, qty: 1 }], method: 'digital' });
  assert.throws(() => ledger.cancelOrder(a.id, meron, '  '), /reason/);
  ledger.setCheckout(a.id, 'T1', 'u');
  ledger.recordPayment({ source: 'chapa', trust: 'api', provider_ref: 'R1', tx_ref: 'T1', amount: 1500 });
  ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 3 }], method: 'cash' });
  ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'digital' }); // never paid
  advance(10);
  ledger.addCashCount(2500, owner);
  const s = ledger.summary();
  assert.equal(s.received, 1500 + 3000);
  assert.equal(s.orders, 2);
  assert.equal(s.cash.diff, -500);
  assert.deepEqual(s.issues.map((i) => i.kind).sort(), ['cash_diff', 'unpaid']);
  assert.equal(s.topItems[0].name_en, 'Bread');
  const en = ledger.reportText(s.day, 'en');
  assert.match(en, /Total received: 45 birr/);
  assert.match(en, /To review: 2/);
  assert.match(ledger.reportText(s.day, 'am'), /ጠቅላላ የገባ: 45 ብር/);
});

test('day boundaries follow Addis Ababa time (UTC+3)', () => {
  const { ledger, meron } = setup('2026-12-21T21:30:00Z'); // 00:30 on the 22nd in Addis
  const o = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'cash' });
  assert.equal(o.day, '2026-12-22');
});

test('product editor: add, edit, hide, reorder; past orders keep their price', () => {
  const { ledger, meron, owner } = setup();
  const sold = ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 2 }], method: 'cash' });

  const sambusa = ledger.saveProduct(owner, { name_en: '  Sambusa ', name_am: 'ሳምቡሳ', price: 1200 });
  assert.equal(sambusa.name_en, 'Sambusa');
  assert.equal(ledger.products().at(-1).id, sambusa.id, 'new products go to the end');
  assert.equal(ledger.saveProduct(owner, { name_en: 'Juice', price: 3500 }).name_am, 'Juice', 'Amharic name defaults to English');

  ledger.saveProduct(owner, { id: BREAD, name_en: 'Bread', name_am: 'ዳቦ', price: 1500 });
  assert.equal(ledger.getOrder(sold.id).total, 2000, 'old order unchanged');
  assert.equal(ledger.getOrder(sold.id).items[0].unit_price, 1000);
  assert.equal(ledger.createOrder({ cashier: meron, items: [{ productId: BREAD, qty: 1 }], method: 'cash' }).total, 1500);

  ledger.saveProduct(owner, { id: TEA, name_en: 'Tea', name_am: 'ሻይ', price: 1500, active: false });
  assert.ok(!ledger.products().find((p) => p.id === TEA), 'hidden from cashier');
  assert.ok(ledger.allProducts().find((p) => p.id === TEA && p.active === false), 'still listed for owner');
  assert.throws(() => ledger.createOrder({ cashier: meron, items: [{ productId: TEA, qty: 1 }], method: 'cash' }), /not sold any more/);

  assert.throws(() => ledger.saveProduct(owner, { name_en: 'bread', price: 100 }), /already exists/);
  assert.throws(() => ledger.saveProduct(owner, { name_en: '', price: 100 }), /Name is required/);
  assert.throws(() => ledger.saveProduct(owner, { name_en: 'X', price: 0 }), /Price/);
  assert.throws(() => ledger.saveProduct(owner, { id: 999, name_en: 'X', price: 100 }), /not found/);

  const ids = ledger.allProducts().map((p) => p.id).reverse();
  assert.deepEqual(ledger.reorderProducts(owner, ids).map((p) => p.id), ids);
  assert.throws(() => ledger.reorderProducts(owner, ids.slice(1)), /every product/);

  const types = ledger.db.prepare("SELECT type FROM events WHERE type LIKE 'product%'").all().map((r) => r.type);
  assert.deepEqual(types, ['product_added', 'product_added', 'product_changed', 'product_changed', 'products_reordered']);
});

test('staff management: add, rules on PINs and names, last owner protected, audit log', () => {
  const { ledger, meron, owner } = setup();
  const code = (fn) => { try { fn(); return null; } catch (e) { return e.code; } };
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Sara', role: 'cashier', pin: '1234' })), 'weak_pin');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Sara', role: 'cashier', pin: '7777' })), 'weak_pin');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Sara', role: 'cashier', pin: '12' })), 'bad_pin');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Sara', role: 'cashier', pin: '1111' })), 'weak_pin');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'meron', role: 'cashier', pin: '4826' })), 'duplicate_name');
  assert.equal(code(() => ledger.createStaff(owner, { name: '  ', role: 'cashier', pin: '4826' })), 'bad_name');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Sara', role: 'boss', pin: '4826' })), 'bad_role');
  const sara = ledger.createStaff(owner, { name: '  Sara  ', role: 'cashier', pin: '4826' });
  assert.equal(sara.name, 'Sara');
  assert.equal(code(() => ledger.createStaff(owner, { name: 'Abel', role: 'cashier', pin: '4826' })), 'pin_taken');
  assert.equal(ledger.login('4826').staff.name, 'Sara');

  // owner can't lock themselves out; the last owner can't be removed
  assert.equal(code(() => ledger.updateStaff(owner, owner.id, { active: false })), 'self_lockout');
  assert.equal(code(() => ledger.updateStaff(owner, owner.id, { role: 'cashier' })), 'self_lockout');
  const co = ledger.createStaff(owner, { name: 'Co', role: 'owner', pin: '5937' });
  ledger.updateStaff(owner, co.id, { role: 'cashier' });
  assert.equal(code(() => ledger.updateStaff({ id: co.id, name: 'Co' }, owner.id, { role: 'cashier' })), 'last_owner');

  // disabling logs out and keeps history; re-enabling needs a new PIN
  const { token } = ledger.login('1111');
  assert.ok(ledger.staffForToken(token));
  ledger.updateStaff(owner, meron.id, { active: false });
  assert.equal(ledger.staffForToken(token), null);
  assert.equal(ledger.login('1111'), null);
  assert.equal(ledger.listStaff().find((s) => s.id === meron.id).active, false);
  assert.equal(code(() => ledger.updateStaff(owner, meron.id, { active: true })), 'pin_required');
  ledger.updateStaff(owner, meron.id, { active: true, pin: '3816' });
  assert.equal(ledger.login('3816').staff.id, meron.id);

  // PIN reset logs that person out
  const s2 = ledger.login('4826').token;
  ledger.setPin(owner, sara.id, '6048');
  assert.equal(ledger.staffForToken(s2), null);
  assert.equal(ledger.login('6048').staff.id, sara.id);
  assert.ok(ledger.listStaff().find((s) => s.id === sara.id).lastLogin);

  const types = ledger.db.prepare("SELECT type, actor FROM events WHERE type IN ('staff_added','staff_changed','pin_changed') AND actor = 'Owner'").all().map((e) => e.type);
  assert.ok(types.includes('staff_added') && types.includes('staff_changed') && types.includes('pin_changed'));
});
