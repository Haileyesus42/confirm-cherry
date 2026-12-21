import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChapaGateway, hmacHex, normaliseVerify, verifyWebhookSignature } from '../src/gateways/chapa.js';
import { parseSms, senderAllowed } from '../src/sms.js';
import { readConfig } from '../src/config.js';

test('webhook signatures: valid body signature, valid secret signature, and forgeries', () => {
  const secret = 'whsec';
  const body = '{"tx_ref":"T1"}';
  assert.equal(verifyWebhookSignature(body, { 'x-chapa-signature': hmacHex(secret, body) }, secret), true);
  assert.equal(verifyWebhookSignature(body, { 'chapa-signature': hmacHex(secret, secret) }, secret), true);
  assert.equal(verifyWebhookSignature(body, { 'x-chapa-signature': hmacHex('other', body) }, secret), false);
  assert.equal(verifyWebhookSignature(body, {}, secret), false);
  assert.equal(verifyWebhookSignature(body, { 'x-chapa-signature': hmacHex(secret, body) }, ''), false);
});

test('verify response is normalised and only "success" with matching tx_ref counts as paid', () => {
  const ok = normaliseVerify({ status: 'success', amount: 45, currency: 'ETB', reference: 'APabc', tx_ref: 'T1', first_name: 'Abebe', last_name: 'K', method: 'telebirr' }, 'T1');
  assert.deepEqual([ok.paid, ok.amount, ok.reference, ok.payer, ok.channel], [true, 4500, 'APabc', 'Abebe K', 'telebirr']);
  assert.equal(normaliseVerify({ status: 'pending', amount: '45.00', tx_ref: 'T1' }, 'T1').paid, false);
  assert.equal(normaliseVerify({ status: 'success', amount: '45.50', tx_ref: 'OTHER' }, 'T1').paid, false);
  assert.equal(normaliseVerify({ status: 'success', amount: '45.50', tx_ref: 'T1' }, 'T1').amount, 4550);
});

test('Chapa gateway calls the documented endpoints with the secret key', async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.endsWith('/transaction/initialize')) return new Response(JSON.stringify({ status: 'success', data: { checkout_url: 'https://checkout.chapa.co/x' } }));
    return new Response(JSON.stringify({ status: 'success', data: { status: 'success', amount: 35, currency: 'ETB', reference: 'R9', tx_ref: 'KP-1' } }));
  };
  const cfg = readConfig({ GATEWAY: 'chapa', CHAPA_SECRET_KEY: 'CHASECK_TEST-abc', PUBLIC_URL: 'https://kiosk.example' });
  const g = new ChapaGateway(cfg, { fetchImpl });
  const { checkoutUrl } = await g.initialize({ txRef: 'KP-1', amount: 3500, orderNo: '#1' });
  assert.equal(checkoutUrl, 'https://checkout.chapa.co/x');
  assert.equal(calls[0].url, 'https://api.chapa.co/v1/transaction/initialize');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer CHASECK_TEST-abc');
  const sent = JSON.parse(calls[0].opts.body);
  assert.deepEqual([sent.amount, sent.currency, sent.tx_ref, sent.callback_url], ['35.00', 'ETB', 'KP-1', 'https://kiosk.example/chapa/callback']);
  const v = await g.verify('KP-1');
  assert.equal(calls[1].url, 'https://api.chapa.co/v1/transaction/verify/KP-1');
  assert.equal(v.paid, true);
  assert.equal(v.amount, 3500);
});

test('Chapa initialize errors are reported', async () => {
  const cfg = readConfig({ GATEWAY: 'chapa', CHAPA_SECRET_KEY: 'k' });
  const g = new ChapaGateway(cfg, { fetchImpl: async () => new Response(JSON.stringify({ status: 'failed', message: 'Invalid API Key' }), { status: 401 }) });
  await assert.rejects(g.initialize({ txRef: 'x', amount: 100, orderNo: '#1' }), /Invalid API Key/);
});

// A real Telebirr "received" SMS, exact layout kept (line breaks, double space before "on"),
// with names, phone digits, transaction number and amounts replaced.
const REAL_RECEIVED = 'Dear Customer \nYou have received ETB 300.00 from ABEBE KEBEDE(2519****0000)  on 20/12/2026 16:13:52. Your transaction number is DLK0TEST01. Your current E-Money Account balance is ETB 1,234.56.\nThank you for using telebirr\nEthio telecom';

test('SMS parser: real Telebirr received message', () => {
  const r = parseSms(REAL_RECEIVED);
  assert.equal(r.ok, true);
  assert.equal(r.amount, 30000, 'payment amount, not the balance');
  assert.equal(r.txId, 'DLK0TEST01');
  assert.equal(r.payer, 'ABEBE KEBEDE');
  assert.equal(r.payerPhone, '2519****0000');
  assert.equal(r.channel, 'telebirr');
  assert.equal(r.sentAt, '2026-12-20T13:13:52.000Z', '16:13:52 Addis time = 13:13:52 UTC');
});

// Formats published in independent open-source Telebirr parsers (placeholders for personal data).
test('SMS parser: bank-to-telebirr, glued words, credited wording', () => {
  const bank = 'Dear Customer, You have received ETB 1,300.00 by transaction number 2610211327 from Commercial Bank of Ethiopia to your telebirr Account 09****1234 - ALMAZ T. Your current balance is ETB 1,389.83.';
  const b = parseSms(bank);
  assert.deepEqual([b.ok, b.amount, b.txId, b.payer, b.channel], [true, 130000, '2610211327', 'Commercial Bank of Ethiopia', 'bank-to-telebirr']);

  const glued = 'You have received ETB 45.00 from Abebe(2519****9789) on 23/10/2026 17:22:20. Your transaction numberis DJN07Y99ZQ. Your current E-Money Account balance is ETB 603.83.';
  const g = parseSms(glued);
  assert.deepEqual([g.ok, g.amount, g.txId, g.payer], [true, 4500, 'DJN07Y99ZQ', 'Abebe']);

  const credited = 'Your account has been credited with ETB 500.00 on 23/10/2026 17:22:20 from Abebe K. Your transaction number is DJN07Y99ZR.';
  const c = parseSms(credited);
  assert.deepEqual([c.ok, c.amount, c.txId], [true, 50000, 'DJN07Y99ZR']);
});

test('SMS parser: outgoing money, promos and messages without a transaction number are rejected', () => {
  assert.equal(parseSms('Dear Customer, You have transferred ETB 45.00 to ABEBE KEBEDE (2519****0000) on 20/12/2026 16:13:52. Your transaction number is DLK0TEST02. Your current balance is ETB 100.00.').reason, 'outgoing');
  assert.equal(parseSms('You have paid ETB 45.00 to Selam Bakery. Your transaction number is DLK0TEST03.').ok, false);
  assert.equal(parseSms('Get 50% bonus on your next package! Dial *999#').ok, false);
  assert.equal(parseSms('You have received ETB 45.00 from ABEBE. Your current balance is ETB 100.00.').reason, 'no_transaction_number');
  // A message that only states a balance must not be read as money received
  assert.equal(parseSms('Your current E-Money Account balance is ETB 1,234.56.').ok, false);
});

// No real Amharic sample yet: this one is constructed from words other Telebirr parsers look for.
test('SMS parser: Amharic received message (constructed)', () => {
  const r = parseSms('ከአበበ ከበደ (2519****1234) 45.00 ብር ተቀብለዋል። የግብይት መለያ ቁጥር፦ DLK0TEST04 ቀሪ ሂሳብ 1,230.00 ብር');
  assert.deepEqual([r.ok, r.amount, r.txId], [true, 4500, 'DLK0TEST04']);
});

test('SMS sender allow-list', () => {
  assert.equal(senderAllowed('127', ['127']), true);
  assert.equal(senderAllowed(' 127 ', ['127']), true);
  assert.equal(senderAllowed('+251911000000', ['127']), false);
  assert.equal(senderAllowed('1270', ['127']), false);
  assert.equal(senderAllowed('telebirr', ['127', 'telebirr']), true);
});

test('Chapa key check reports a rejected key (real API response shape)', async () => {
  const cfg = readConfig({ GATEWAY: 'chapa', CHAPA_SECRET_KEY: 'CHASECK_TEST-bad' });
  // Response body exactly as Chapa's live API returned it for an invalid key
  const body = { message: "Invalid API Key or the business can't accept payments at the moment. Please verify your API key and ensure the account is active and able to process payments.", status: 'failed', data: null };
  const g = new ChapaGateway(cfg, { fetchImpl: async (url) => { assert.equal(url, 'https://api.chapa.co/v1/banks'); return new Response(JSON.stringify(body), { status: 401 }); } });
  const r = await g.checkKey();
  assert.deepEqual([r.ok, r.status], [false, 401]);
  assert.match(r.message, /Invalid API Key/);
  await assert.rejects(new ChapaGateway(cfg, { fetchImpl: async () => new Response(JSON.stringify(body), { status: 401 }) }).initialize({ txRef: 'x', amount: 100, orderNo: '#1' }), /Invalid API Key/);
});
