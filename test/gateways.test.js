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

// NOTE: these sample messages are invented to test the parser. Replace them with real
// Telebirr SMS samples (personal details removed) before relying on SMS matching.
test('SMS parser: incoming payment is parsed, outgoing payment is ignored', () => {
  const incoming = 'Dear Customer, you have received ETB 45.00 from Abebe Kebede (2519****1234) on 21/12/2026 10:42. Your transaction number is CLK7QW2E9R. Balance ETB 1,230.00';
  const r = parseSms(incoming);
  assert.equal(r.ok, true);
  assert.equal(r.amount, 4500);
  assert.equal(r.txId, 'CLK7QW2E9R');
  assert.equal(r.payer, 'Abebe Kebede');
  const outgoing = 'You have paid ETB 45.00 to Selam Bakery. Your transaction number is CLK7QW2E9S.';
  assert.equal(parseSms(outgoing).ok, false);
  const am = 'ከአበበ ከበደ (2519****1234) 45.00 ብር ተቀብለዋል። የግብይት ቁጥር: CLK7QW2E9T';
  const ra = parseSms(am);
  assert.equal(ra.ok, true);
  assert.equal(ra.amount, 4500);
  assert.equal(ra.txId, 'CLK7QW2E9T');
});

test('SMS sender allow-list', () => {
  assert.equal(senderAllowed('127', ['127']), true);
  assert.equal(senderAllowed('+251911000000', ['127']), false);
});
