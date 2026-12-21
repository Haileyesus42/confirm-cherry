import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { readConfig } from '../src/config.js';
import { hmacHex } from '../src/gateways/chapa.js';

const quiet = { error() {}, log() {} };

async function start(env = {}, opts = {}) {
  const cfg = readConfig({ DEMO: '1', GATEWAY: 'mock', DB_FILE: ':memory:', PORT: '0', MOCK_WEBHOOK_DELAY_MS: '20', POLL_MS: '200', SMS_DEVICE_TOKEN: 'dev-token', ...env });
  const app = createApp(cfg, { logger: quiet, ...opts });
  app.ledger.seed({ demo: true });
  const port = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const jar = {};
  const call = async (who, path, { method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(jar[who] ? { Cookie: jar[who] } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) jar[who] = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  await call('cashier', '/api/login', { method: 'POST', body: { pin: '1111' } });
  await call('owner', '/api/login', { method: 'POST', body: { pin: '9999' } });
  return { app, base, call };
}

async function until(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('timed out');
}

test('mock gateway end to end: order -> checkout -> signed webhook -> verified -> paid', async (t) => {
  const { app, call } = await start();
  t.after(() => app.close());
  const { status, data } = await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 1, qty: 2 }, { productId: 3, qty: 1 }], method: 'digital' } });
  assert.equal(status, 201);
  assert.match(data.order.checkout_url, /\/mock-chapa\/checkout\//);
  await call('cashier', `/api/demo/pay/${data.order.id}`, { method: 'POST', body: {} });
  const paid = await until(async () => { const r = await call('cashier', `/api/orders/${data.order.id}`); return r.data.order.status === 'paid' && r.data.order; });
  assert.equal(paid.payment.amount, 3500);
  const s = await call('owner', '/api/summary');
  assert.equal(s.data.summary.received, 3500);
});

test('auth: login required, owner-only routes, JSON required', async (t) => {
  const { app, call } = await start();
  t.after(() => app.close());
  assert.equal((await call('nobody', '/api/products')).status, 401);
  assert.equal((await call('cashier', '/api/summary')).status, 403);
  assert.equal((await call('owner', '/api/summary')).status, 200);
  assert.equal((await call('cashier', '/api/orders', { method: 'POST', body: 'items=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
  assert.equal((await call('x', '/api/login', { method: 'POST', body: { pin: '0000' } })).status, 401);
});

test('webhook with a bad signature is rejected and changes nothing', async (t) => {
  const { app, call } = await start();
  t.after(() => app.close());
  const r = await call('x', '/webhooks/chapa', { method: 'POST', body: { tx_ref: 'anything' }, headers: { 'x-chapa-signature': 'deadbeef' } });
  assert.equal(r.status, 401);
});

test('real Chapa mode: webhook triggers verify; backup check confirms when no webhook comes', async (t) => {
  const tx = new Map();
  const fetchImpl = async (url, opts = {}) => {
    if (url.startsWith('https://api.chapa.co/v1/transaction/initialize')) {
      const b = JSON.parse(opts.body);
      tx.set(b.tx_ref, { status: 'pending', amount: b.amount, currency: 'ETB', tx_ref: b.tx_ref });
      return new Response(JSON.stringify({ status: 'success', data: { checkout_url: `https://checkout.chapa.co/${b.tx_ref}` } }));
    }
    if (url.startsWith('https://api.chapa.co/v1/transaction/verify/')) {
      const ref = decodeURIComponent(url.split('/').pop());
      const d = tx.get(ref);
      return d ? new Response(JSON.stringify({ status: 'success', data: d })) : new Response(JSON.stringify({ status: 'failed' }), { status: 404 });
    }
    return globalThis.fetch(url, opts); // test's own calls to the local server
  };
  const { app, call } = await start({ GATEWAY: 'chapa', CHAPA_SECRET_KEY: 'CHASECK_TEST-x', CHAPA_WEBHOOK_SECRET: 'whsec', POLL_MS: '100000' }, { fetchImpl });
  t.after(() => app.close());

  // 1) webhook path
  const a = (await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 2, qty: 1 }], method: 'digital' } })).data.order;
  assert.match(a.checkout_url, /^https:\/\/checkout\.chapa\.co\//);
  // A webhook arriving before the payment is really done must not mark it paid
  const early = JSON.stringify({ event: 'charge.success', tx_ref: a.tx_ref });
  await call('x', '/webhooks/chapa', { method: 'POST', body: early, headers: { 'x-chapa-signature': hmacHex('whsec', early) } });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await call('cashier', `/api/orders/${a.id}`)).data.order.status, 'awaiting');
  Object.assign(tx.get(a.tx_ref), { status: 'success', reference: 'APREF1', first_name: 'Abebe' });
  await call('x', '/webhooks/chapa', { method: 'POST', body: early, headers: { 'x-chapa-signature': hmacHex('whsec', early) } });
  const paidA = await until(async () => { const o = (await call('cashier', `/api/orders/${a.id}`)).data.order; return o.status === 'paid' && o; });
  assert.equal(paidA.payment.provider_ref, 'APREF1');

  // 2) no webhook: the cashier screen's backup check confirms it
  const b = (await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 1, qty: 1 }], method: 'digital' } })).data.order;
  Object.assign(tx.get(b.tx_ref), { status: 'success', reference: 'APREF2' });
  const checked = await call('cashier', `/api/orders/${b.id}/check`, { method: 'POST', body: {} });
  assert.equal(checked.data.order.status, 'paid');
});

test('background poller confirms a payment with no webhook and no cashier action', async (t) => {
  const tx = new Map();
  const fetchImpl = async (url, opts = {}) => {
    if (url.endsWith('/transaction/initialize')) {
      const b = JSON.parse(opts.body);
      tx.set(b.tx_ref, { status: 'pending', amount: b.amount, currency: 'ETB', tx_ref: b.tx_ref });
      return new Response(JSON.stringify({ status: 'success', data: { checkout_url: 'https://checkout.chapa.co/x' } }));
    }
    const d = tx.get(decodeURIComponent(url.split('/').pop()));
    return new Response(JSON.stringify({ status: 'success', data: d }));
  };
  const { app, call } = await start({ GATEWAY: 'chapa', CHAPA_SECRET_KEY: 'k', POLL_MS: '200' }, { fetchImpl });
  t.after(() => app.close());
  const o = (await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 4, qty: 1 }], method: 'digital' } })).data.order;
  Object.assign(tx.get(o.tx_ref), { status: 'success', reference: 'POLLREF' });
  const paid = await until(async () => { const r = (await call('cashier', `/api/orders/${o.id}`)).data.order; return r.status === 'paid' && r; });
  assert.equal(paid.payment.provider_ref, 'POLLREF');
});

test('SMS forwarder: real Telebirr layout pays the waiting order, using the time printed in the SMS', async (t) => {
  const { app, call } = await start({ GATEWAY: 'none' });
  t.after(() => app.close());
  const order = (await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 5, qty: 1 }], method: 'digital' } })).data.order; // 30 birr
  const addis = new Date(Date.now() + 3 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${p(addis.getUTCDate())}/${p(addis.getUTCMonth() + 1)}/${addis.getUTCFullYear()} ${p(addis.getUTCHours())}:${p(addis.getUTCMinutes())}:${p(addis.getUTCSeconds())}`;
  const text = `Dear Customer \nYou have received ETB 30.00 from ABEBE KEBEDE(2519****0000)  on ${stamp}. Your transaction number is DLK0TEST09. Your current E-Money Account balance is ETB 1,234.56.\nThank you for using telebirr\nEthio telecom`;
  const r = await call('x', '/api/sms', { method: 'POST', body: { from: '127', text, receivedAt: '2001-01-01T00:00:00Z' }, headers: { 'X-Device-Token': 'dev-token' } });
  assert.equal(r.data.matchedOrder, order.no);
  const paid = (await call('cashier', `/api/orders/${order.id}`)).data.order;
  assert.equal(paid.payment.payer, 'ABEBE KEBEDE');
  assert.equal(paid.payment.amount, 3000);
  assert.ok(Math.abs(new Date(paid.payment.received_at) - Date.now()) < 5000, 'time taken from the SMS, not the bogus phone time');
});

test('SMS forwarder: device token required, wrong sender ignored, payment matched to waiting order', async (t) => {
  const { app, call } = await start({ GATEWAY: 'none' });
  t.after(() => app.close());
  const order = (await call('cashier', '/api/orders', { method: 'POST', body: { items: [{ productId: 1, qty: 2 }, { productId: 3, qty: 1 }], method: 'digital' } })).data.order;
  assert.equal(order.checkout_url, null);
  const text = 'You have received ETB 35.00 from Abebe Kebede (2519****1234). Your transaction number is CLK7QW2E9R.';
  assert.equal((await call('x', '/api/sms', { method: 'POST', body: { from: '127', text } })).status, 401);
  const wrong = await call('x', '/api/sms', { method: 'POST', body: { from: '+251900000000', text }, headers: { 'X-Device-Token': 'dev-token' } });
  assert.equal(wrong.data.accepted, false);
  const ok = await call('x', '/api/sms', { method: 'POST', body: { from: '127', text }, headers: { 'X-Device-Token': 'dev-token' } });
  assert.equal(ok.data.accepted, true);
  assert.equal(ok.data.matchedOrder, order.no);
  const dup = await call('x', '/api/sms', { method: 'POST', body: { from: '127', text }, headers: { 'X-Device-Token': 'dev-token' } });
  assert.equal(dup.data.duplicate, true);
});

test('product editor API: owner only, prices in birr, cashiers notified live', async (t) => {
  const { app, base, call } = await start();
  t.after(() => app.close());
  assert.equal((await call('cashier', '/api/products', { method: 'POST', body: { name_en: 'X', price: '10' } })).status, 403);
  assert.equal((await call('cashier', '/api/products/all')).status, 403);

  // a cashier phone listening for live updates
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '2222' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ctrl = new AbortController();
  const stream = await fetch(base + '/api/stream', { headers: { Cookie: cookie }, signal: ctrl.signal });
  const reader = stream.body.getReader();
  t.after(() => ctrl.abort());
  const seen = (async () => {
    let buf = '';
    for (;;) { const { value, done } = await reader.read(); if (done) return false; buf += new TextDecoder().decode(value); if (buf.includes('products_changed')) return true; }
  })();

  const added = await call('owner', '/api/products', { method: 'POST', body: { name_en: 'Sambusa', name_am: 'ሳምቡሳ', price: '12.50' } });
  assert.equal(added.status, 201);
  assert.equal(added.data.product.price, 1250);
  assert.equal(await seen, true);
  assert.ok((await call('cashier', '/api/products')).data.products.find((p) => p.name_en === 'Sambusa'));

  assert.equal((await call('owner', '/api/products', { method: 'POST', body: { name_en: 'Y', price: 'abc' } })).status, 400);
  const id = added.data.product.id;
  const hidden = await call('owner', `/api/products/${id}`, { method: 'POST', body: { name_en: 'Sambusa', name_am: 'ሳምቡሳ', price: '12.50', active: false } });
  assert.equal(hidden.data.product.active, false);
  assert.ok(!(await call('cashier', '/api/products')).data.products.find((p) => p.id === id));
  const all = (await call('owner', '/api/products/all')).data.products.map((p) => p.id);
  const reordered = await call('owner', '/api/products/order', { method: 'POST', body: { ids: [...all].reverse() } });
  assert.deepEqual(reordered.data.products.map((p) => p.id), [...all].reverse());
});

test('staff API: owner only; turning a cashier off logs them out and closes their live screen', async (t) => {
  const { app, base, call } = await start();
  t.after(() => app.close());
  assert.equal((await call('cashier', '/api/staff')).status, 403);
  const list = (await call('owner', '/api/staff')).data.staff;
  const meron = list.find((s) => s.name === 'Meron');
  assert.equal(list.some((s) => 'pin_hash' in s), false);

  const ctrl = new AbortController();
  t.after(() => ctrl.abort());
  const stream = await fetch(base + '/api/stream', { headers: { Cookie: (await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pin":"1111"}' })).headers.get('set-cookie').split(';')[0] }, signal: ctrl.signal });
  const reader = stream.body.getReader();
  const closed = (async () => { let buf = ''; for (;;) { const { value, done } = await reader.read(); if (done) return buf.includes('event: logout'); buf += new TextDecoder().decode(value); } })();

  const off = await call('owner', `/api/staff/${meron.id}`, { method: 'POST', body: { active: false } });
  assert.equal(off.status, 200);
  assert.equal(await closed, true);
  assert.equal((await call('cashier', '/api/products')).status, 401);

  const added = await call('owner', '/api/staff', { method: 'POST', body: { name: 'Sara', role: 'cashier', pin: '4826' } });
  assert.equal(added.status, 201);
  assert.equal((await call('owner', '/api/staff', { method: 'POST', body: { name: 'Abel', role: 'cashier', pin: '4826' } })).data.error, 'pin_taken');
  assert.equal((await call('owner', `/api/staff/${added.data.person.id}/pin`, { method: 'POST', body: { pin: '6048' } })).status, 200);
  assert.equal((await call('sara', '/api/login', { method: 'POST', body: { pin: '6048' } })).status, 200);
  // owner resetting their own PIN stays logged in
  const me = list.find((s) => s.name === 'Owner');
  assert.equal((await call('owner', `/api/staff/${me.id}/pin`, { method: 'POST', body: { pin: '8361' } })).status, 200);
  assert.equal((await call('owner', '/api/summary')).status, 200);
});
