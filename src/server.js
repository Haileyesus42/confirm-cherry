import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, readConfig } from './config.js';
import { openDb } from './db.js';
import { Ledger } from './ledger.js';
import { PaymentService } from './payments.js';
import { ChapaGateway, verifyWebhookSignature } from './gateways/chapa.js';
import { MockGateway } from './gateways/mock.js';
import { loadPatterns, parseSms, senderAllowed } from './sms.js';
import { sendTelegram, startDailyReport } from './telegram.js';
import { addisDay, HttpError, parseBirr, safeEqual } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg' };

export function createApp(cfg, { fetchImpl = globalThis.fetch, logger = console, smsPatterns } = {}) {
  const db = openDb(cfg.dbFile);
  const ledger = new Ledger(db, cfg);
  let port = cfg.port;
  const localUrl = () => `http://127.0.0.1:${port}`;
  const gateway = cfg.gateway === 'chapa' ? new ChapaGateway(cfg, { fetchImpl })
    : cfg.gateway === 'mock' ? new MockGateway(cfg, { localUrl }) : null;
  const payments = new PaymentService(ledger, gateway, cfg, { logger });
  const patterns = smsPatterns || loadPatterns();
  const clients = new Map(); // live screen -> session token
  const loginAttempts = new Map();

  ledger.on('change', (evt) => {
    const data = `event: change\ndata: ${JSON.stringify(slimEvent(evt))}\n\n`;
    for (const [c, token] of clients) {
      // Someone disabled, or whose PIN/role changed, stops receiving live data at once.
      if (evt.type === 'staff_changed' && !ledger.staffForToken(token)) { c.write('event: logout\ndata: {}\n\n'); c.end(); clients.delete(c); continue; }
      c.write(data);
    }
  });

  const routes = [];
  const route = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, ...opts });
  };

  // ---------- pages ----------
  route('GET', '/', (req, res) => redirect(res, '/cashier'));
  route('GET', '/cashier', (req, res) => sendFile(res, path.join(PUBLIC, 'cashier.html')));
  route('GET', '/owner', (req, res) => sendFile(res, path.join(PUBLIC, 'owner.html')));
  route('GET', '/vendor/qrcode.js', (req, res) => sendFile(res, path.join(ROOT, 'node_modules/qrcode-generator/qrcode.js')));

  // ---------- auth ----------
  route('POST', '/api/login', async (req, res) => {
    const ip = req.socket.remoteAddress || 'x';
    const now = Date.now();
    const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < 60000);
    if (recent.length >= 8) throw new HttpError(429, 'too_many', 'Too many attempts, wait a minute');
    recent.push(now);
    loginAttempts.set(ip, recent);
    const { pin } = await readJson(req);
    const s = ledger.login(String(pin || ''));
    if (!s) throw new HttpError(401, 'bad_pin', 'Wrong PIN');
    loginAttempts.delete(ip);
    res.setHeader('Set-Cookie', `sid=${s.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${14 * 86400}${cfg.cookieSecure ? '; Secure' : ''}`);
    json(res, 200, { staff: s.staff });
  });
  route('POST', '/api/logout', (req, res) => {
    ledger.logout(cookies(req).sid);
    res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
    json(res, 200, { ok: true });
  });
  route('GET', '/api/me', (req, res, { staff }) => json(res, 200, { staff, config: publicConfig() }), { auth: 'any' });

  // ---------- cashier ----------
  route('GET', '/api/products', (req, res) => json(res, 200, { products: ledger.products() }), { auth: 'any' });
  route('POST', '/api/orders', async (req, res, { staff }) => {
    const body = await readJson(req);
    let order = ledger.createOrder({ cashier: staff, items: body.items, method: body.method });
    if (body.method === 'digital') order = await payments.startCharge(order);
    json(res, 201, { order });
  }, { auth: 'any' });
  route('GET', '/api/orders', (req, res, { url }) => json(res, 200, { orders: ledger.recentOrders(dayParam(url), 30) }), { auth: 'any' });
  route('GET', '/api/orders/:id', (req, res, { params }) => json(res, 200, { order: ledger.requireOrder(params.id) }), { auth: 'any' });
  route('POST', '/api/orders/:id/cash', (req, res, { staff, params }) => json(res, 200, { order: ledger.markCash(params.id, staff) }), { auth: 'any' });
  route('POST', '/api/orders/:id/cancel', async (req, res, { staff, params }) => {
    const { reason } = await readJson(req);
    json(res, 200, { order: ledger.cancelOrder(params.id, staff, reason) });
  }, { auth: 'any' });
  route('POST', '/api/orders/:id/check', async (req, res, { params }) => {
    const o = ledger.requireOrder(params.id);
    if (o.status === 'awaiting' && o.tx_ref) await payments.confirm(o.tx_ref, 'manual');
    json(res, 200, { order: ledger.requireOrder(params.id) });
  }, { auth: 'any' });
  route('GET', '/api/payments/unmatched', (req, res) => json(res, 200, { payments: ledger.unmatchedPayments().filter((p) => !p.issue || p.issue === 'unknown_tx_ref') }), { auth: 'any' });
  route('POST', '/api/payments/:id/tag', async (req, res, { staff, params }) => {
    const { items } = await readJson(req);
    json(res, 200, { order: ledger.tagPayment(params.id, staff, items) });
  }, { auth: 'any' });

  // ---------- owner: products ----------
  const productBody = (b) => {
    const price = parseBirr(b.price);
    if (price === null) throw new HttpError(400, 'bad_price', 'Enter a price like 15 or 15.50');
    return { name_en: b.name_en, name_am: b.name_am, price, active: b.active };
  };
  route('GET', '/api/products/all', (req, res) => json(res, 200, { products: ledger.allProducts() }), { auth: 'owner' });
  route('POST', '/api/products', async (req, res, { staff }) => {
    json(res, 201, { product: ledger.saveProduct(staff, productBody(await readJson(req))) });
  }, { auth: 'owner' });
  route('POST', '/api/products/order', async (req, res, { staff }) => {
    const { ids } = await readJson(req);
    json(res, 200, { products: ledger.reorderProducts(staff, ids) });
  }, { auth: 'owner' });
  route('POST', '/api/products/:id', async (req, res, { staff, params }) => {
    json(res, 200, { product: ledger.saveProduct(staff, { ...productBody(await readJson(req)), id: params.id }) });
  }, { auth: 'owner' });

  // ---------- owner ----------
  route('GET', '/api/summary', (req, res, { url }) => json(res, 200, { summary: ledger.summary(dayParam(url)), recent: ledger.recentOrders(dayParam(url), 15) }), { auth: 'owner' });
  route('GET', '/api/report', (req, res, { url }) => json(res, 200, { text: ledger.reportText(dayParam(url), url.searchParams.get('lang') === 'am' ? 'am' : 'en'), telegram: !!(cfg.telegram.botToken && cfg.telegram.chatId) }), { auth: 'owner' });
  // ---------- staff (owner) ----------
  route('GET', '/api/staff', (req, res) => json(res, 200, { staff: ledger.listStaff() }), { auth: 'owner' });
  route('POST', '/api/staff', async (req, res, { staff }) => {
    const b = await readJson(req);
    json(res, 201, { person: ledger.createStaff(staff, { name: b.name, role: b.role, pin: b.pin }) });
  }, { auth: 'owner' });
  route('POST', '/api/staff/:id', async (req, res, { staff, params }) => {
    const b = await readJson(req);
    json(res, 200, { person: ledger.updateStaff(staff, params.id, { name: b.name, role: b.role, active: b.active, pin: b.pin }) });
  }, { auth: 'owner' });
  route('POST', '/api/staff/:id/pin', async (req, res, { staff, params }) => {
    const b = await readJson(req);
    json(res, 200, ledger.setPin(staff, params.id, b.pin, cookies(req).sid));
  }, { auth: 'owner' });
  route('POST', '/api/report/send', async (req, res, { staff }) => {
    const body = await readJson(req);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(body.day || '') ? body.day : ledger.today();
    try {
      await sendTelegram(cfg, ledger.reportText(day, body.lang === 'am' ? 'am' : 'en'), { fetchImpl });
    } catch (err) {
      throw new HttpError(502, 'telegram_error', err.message);
    }
    ledger.log('report_sent', { actor: staff.name, data: { day } });
    json(res, 200, { ok: true });
  }, { auth: 'owner' });
  route('POST', '/api/cash-count', async (req, res, { staff }) => {
    const { amount } = await readJson(req);
    const santim = parseBirr(amount);
    if (santim === null) throw new HttpError(400, 'bad_amount', 'Enter an amount like 1120 or 1120.50');
    ledger.addCashCount(santim, staff);
    json(res, 200, { summary: ledger.summary() });
  }, { auth: 'owner' });
  route('POST', '/api/review', async (req, res, { staff }) => {
    const { key, note } = await readJson(req);
    if (!key) throw new HttpError(400, 'bad_key', 'Missing issue key');
    ledger.review(key, staff, note);
    json(res, 200, { summary: ledger.summary() });
  }, { auth: 'owner' });

  // ---------- live updates ----------
  route('GET', '/api/stream', (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    clients.set(res, cookies(req).sid);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
  }, { auth: 'any', keepOpen: true });

  // ---------- Chapa ----------
  route('POST', '/webhooks/chapa', async (req, res) => {
    const raw = await readBody(req);
    const secret = cfg.gateway === 'mock' ? cfg.mock.webhookSecret : cfg.chapa.webhookSecret;
    if (secret && !verifyWebhookSignature(raw, req.headers, secret)) {
      ledger.log('webhook_rejected', { actor: 'chapa', data: { reason: 'bad_signature' } });
      throw new HttpError(401, 'bad_signature', 'Invalid signature');
    }
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { throw new HttpError(400, 'bad_json', 'Invalid JSON'); }
    const txRef = body.tx_ref || body.trx_ref || body.data?.tx_ref;
    json(res, 200, { received: true });
    if (typeof txRef === 'string' && txRef.length < 120) await payments.confirm(txRef, 'webhook');
  });
  route('GET', '/chapa/callback', async (req, res, { url }) => {
    const txRef = url.searchParams.get('trx_ref') || url.searchParams.get('tx_ref');
    json(res, 200, { received: true });
    if (txRef && txRef.length < 120) await payments.confirm(txRef, 'callback');
  });
  route('GET', '/pay/done', (req, res) => sendFile(res, path.join(PUBLIC, 'pay-done.html')));

  if (gateway?.name === 'mock') {
    route('GET', '/mock-chapa/checkout/:txRef', (req, res, { params }) => html(res, gateway.checkoutPage(decodeURIComponent(params.txRef))));
    route('POST', '/mock-chapa/checkout/:txRef/pay', (req, res, { params }) => {
      const txRef = decodeURIComponent(params.txRef);
      gateway.pay(txRef);
      redirect(res, `/mock-chapa/checkout/${encodeURIComponent(txRef)}`);
    });
    // The cashier's "Demo: payment arrives" button
    route('POST', '/api/demo/pay/:id', (req, res, { params }) => {
      const o = ledger.requireOrder(params.id);
      if (!o.tx_ref || !gateway.pay(o.tx_ref)) throw new HttpError(409, 'no_checkout', 'Order has no test checkout');
      json(res, 200, { ok: true });
    }, { auth: 'any' });
  }

  // ---------- SMS forwarder (personal Telebirr accounts) ----------
  route('POST', '/api/sms', async (req, res) => {
    const token = req.headers['x-device-token'] || '';
    if (!cfg.sms.deviceToken || !safeEqual(token, cfg.sms.deviceToken)) throw new HttpError(401, 'bad_token', 'Unknown device');
    const raw = await readBody(req);
    let body;
    try {
      body = (req.headers['content-type'] || '').includes('application/json') ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw));
    } catch {
      throw new HttpError(400, 'bad_json', 'Invalid JSON');
    }
    const from = body.from || body.sender || body.number;
    const text = body.text || body.message || body.body;
    if (!senderAllowed(from, cfg.sms.allowedSenders)) {
      ledger.log('sms_ignored', { actor: 'sms', data: { reason: 'sender_not_allowed', from: String(from).slice(0, 30) } });
      return json(res, 202, { accepted: false, reason: 'sender_not_allowed' });
    }
    const parsed = parseSms(text, patterns);
    if (!parsed.ok) {
      // Outgoing payments and promos are normal; anything else that mentions money is logged so
      // the owner (or a developer) can add the new wording.
      if (parsed.reason !== 'outgoing' && parsed.reason !== 'not_a_payment') {
        ledger.log('sms_unparsed', { actor: 'sms', data: { reason: parsed.reason, text: String(text).slice(0, 300) } });
      }
      return json(res, 202, { accepted: false, reason: parsed.reason });
    }
    // Time of payment: the time printed in the SMS, else the phone's receive time, else now.
    // Never accept a time in the future or more than a day old.
    const sane = (d) => d && !Number.isNaN(d.getTime()) && d <= new Date(ledger.now().getTime() + 120000) && ledger.now() - d < 86400000;
    const rawAt = body.receivedAt || body.received_at || body.timestamp;
    const phoneAt = rawAt ? new Date(/^\d+$/.test(String(rawAt)) ? Number(rawAt) : rawAt) : null;
    const smsAt = parsed.sentAt ? new Date(parsed.sentAt) : null;
    const at = sane(smsAt) ? smsAt : sane(phoneAt) ? phoneAt : ledger.now();
    const result = ledger.recordPayment({
      source: 'sms', trust: 'sms', provider_ref: parsed.txId, amount: parsed.amount,
      payer: parsed.payer, channel: parsed.channel, received_at: new Date(Math.min(at.getTime(), ledger.now().getTime())).toISOString(),
      raw: { text: String(text).slice(0, 500), pattern: parsed.pattern, payerPhone: parsed.payerPhone },
    });
    json(res, 200, { accepted: true, duplicate: result.duplicate, matchedOrder: result.order?.no || null });
  });

  // ---------- plumbing ----------
  function publicConfig() {
    return { business: cfg.businessName, gateway: cfg.gateway, demo: cfg.demo, staticPay: cfg.gateway === 'none' ? cfg.staticPay : null };
  }

  async function handle(req, res) {
    setSecurityHeaders(res);
    const url = new URL(req.url, 'http://x');
    try {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) {
        if (req.method === 'GET' && serveStatic(url.pathname, res)) return;
        throw new HttpError(404, 'not_found', 'Not found');
      }
      const m = url.pathname.match(r.re);
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      let staff = null;
      if (r.auth) {
        staff = ledger.staffForToken(cookies(req).sid);
        if (!staff) throw new HttpError(401, 'login_required', 'Please log in');
        if (r.auth === 'owner' && staff.role !== 'owner') throw new HttpError(403, 'owner_only', 'Owner only');
        if (req.method === 'POST' && !String(req.headers['content-type'] || '').includes('application/json')) {
          throw new HttpError(415, 'json_required', 'Send JSON');
        }
      }
      await r.handler(req, res, { url, params, staff });
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof HttpError) return json(res, err.status, { error: err.code, message: err.message });
      if (/order is closed|cannot change|append-only|cannot be deleted/.test(err.message)) return json(res, 409, { error: 'locked', message: err.message });
      logger.error?.(err);
      json(res, 500, { error: 'server_error', message: 'Something went wrong' });
    }
  }

  const server = http.createServer(handle);
  return {
    cfg, db, ledger, payments, gateway, server,
    listen(p = cfg.port, host = cfg.host) {
      return new Promise((resolve) => server.listen(p, host, () => {
        port = server.address().port;
        payments.startPolling();
        startDailyReport(ledger, cfg, { logger });
        resolve(port);
      }));
    },
    close() {
      payments.stop();
      for (const c of clients.keys()) c.end();
      return new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
    },
  };
}

function slimEvent(evt) {
  const o = evt.order;
  return {
    type: evt.type,
    orderId: o?.id, orderNo: o?.no, total: o?.total, status: o?.status, method: o?.method,
    payer: evt.payment?.payer || o?.payment?.payer || null,
    paymentId: evt.payment?.id || null, amount: evt.payment?.amount || null, day: evt.day || o?.day || evt.payment?.day,
  };
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'");
}

function serveStatic(pathname, res) {
  const file = path.resolve(PUBLIC, '.' + decodeURIComponent(pathname));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  sendFile(res, file);
  return true;
}

function sendFile(res, file) {
  if (!fs.existsSync(file)) throw new HttpError(404, 'not_found', 'Not found');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function html(res, body) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function redirect(res, to) {
  res.writeHead(303, { Location: to });
  res.end();
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
}

function dayParam(url) {
  const d = url.searchParams.get('day');
  return /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : addisDay();
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'too_large', 'Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'bad_json', 'Invalid JSON'); }
}

function lanAddresses() {
  // On some Android phones (Termux) reading network interfaces is not allowed; just skip it.
  try {
    return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  } catch { return []; }
}

// ---------- run directly ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadDotEnv();
  const demo = process.argv.includes('--demo');
  const cfg = readConfig(demo ? { DEMO: '1', GATEWAY: process.env.GATEWAY || 'mock' } : {});
  const app = createApp(cfg);
  const created = app.ledger.seed({ demo: cfg.demo, ownerPin: cfg.ownerPin });
  app.listen().then((port) => {
    console.log(`\nKiosk Pay running on http://localhost:${port}  (gateway: ${cfg.gateway}${cfg.demo ? ', DEMO data in memory' : ''})`);
    console.log(`  Cashier: http://localhost:${port}/cashier`);
    console.log(`  Owner:   http://localhost:${port}/owner`);
    for (const ip of lanAddresses()) console.log(`  Other phones on the same Wi-Fi: http://${ip}:${port}/cashier`);
    for (const s of created) console.log(`  Created ${s.role} "${s.name}" with PIN ${s.pin}${s.generated ? '  <- write this down' : ''}`);
    if (cfg.gateway === 'chapa') {
      console.log(`  Set your Chapa webhook URL to ${cfg.publicUrl}/webhooks/chapa`);
      console.log(`  Chapa mode: ${cfg.chapa.secretKey.startsWith('CHASECK_TEST') ? 'TEST (no real money)' : 'LIVE (real money)'}`);
      app.gateway.checkKey().then((r) => {
        if (r.ok) console.log('  Chapa key accepted.');
        else console.error(`\n  !! Chapa rejected the key (HTTP ${r.status}): ${r.message}\n  !! Payments will NOT be confirmed until this is fixed.\n`);
      }).catch((err) => console.error(`\n  !! Could not reach Chapa: ${err.message}\n`));
    }
  });
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
