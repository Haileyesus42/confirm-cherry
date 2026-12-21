// Real Chapa test, run on your own computer with your own key (the key never leaves your machine).
//
//   CHAPA_SECRET_KEY=CHASECK_TEST-... npm run chapa-check
//   (or put CHAPA_SECRET_KEY in .env)
//
// 1. checks that Chapa accepts the key
// 2. creates a 10 birr checkout and prints the link (open it on your phone and pay)
// 3. asks Chapa's verify API every 2 seconds and reports how long confirmation took,
//    plus which fields Chapa returned (so payer name / payment method can be confirmed)
import { loadDotEnv, readConfig } from '../src/config.js';
import { ChapaGateway } from '../src/gateways/chapa.js';

loadDotEnv();
if (!process.env.CHAPA_SECRET_KEY) {
  console.error('Set CHAPA_SECRET_KEY (your CHASECK_TEST-... key) in the environment or in .env');
  process.exit(1);
}
const cfg = readConfig({ GATEWAY: 'chapa', PUBLIC_URL: process.env.PUBLIC_URL || 'https://example.com' });
const live = !cfg.chapa.secretKey.startsWith('CHASECK_TEST');
const g = new ChapaGateway(cfg);
const amountBirr = Number(process.argv[2] || 10);

console.log(`\nChapa check (${live ? 'LIVE KEY: REAL MONEY' : 'test key: no real money'})\n`);
if (live && !process.argv.includes('--live-ok')) {
  console.error('This is a LIVE key. Re-run with --live-ok if you really want to make a real payment.');
  process.exit(1);
}

const key = await g.checkKey();
console.log(`1. Key: ${key.ok ? 'accepted' : `REJECTED (HTTP ${key.status}) ${key.message}`}`);
if (!key.ok) process.exit(1);

const txRef = `KP-CHECK-${Date.now()}`;
const t0 = Date.now();
const { checkoutUrl } = await g.initialize({ txRef, amount: Math.round(amountBirr * 100), orderNo: '#CHECK' });
console.log(`2. Checkout created in ${Date.now() - t0} ms for ${amountBirr} birr`);
console.log(`\n   Open on your phone and pay:\n   ${checkoutUrl}\n`);
console.log("   (Use Chapa's test payment details from your dashboard / docs. Press Ctrl+C to stop.)\n");

const started = Date.now();
let last = '';
for (;;) {
  await new Promise((r) => setTimeout(r, 2000));
  let v;
  try { v = await g.verify(txRef); } catch (err) { console.log(`   verify error: ${err.message}`); continue; }
  if (v.status !== last) { console.log(`   ${new Date().toLocaleTimeString()}  status: ${v.status}`); last = v.status; }
  if (v.paid) {
    console.log(`\n3. CONFIRMED ${((Date.now() - started) / 1000).toFixed(1)} s after the link was shown`);
    console.log(`   amount: ${v.amount / 100} ${v.currency}   reference: ${v.reference}   payer: ${v.payer ?? '(none)'}   method: ${v.channel ?? '(none)'}`);
    console.log(`   fields Chapa returned: ${Object.keys(v.raw || {}).join(', ')}`);
    console.log('\nShare the lines above (remove any names, emails or phone numbers) so the app can use the right fields.');
    process.exit(0);
  }
  if (Date.now() - started > 15 * 60000) { console.log('Gave up after 15 minutes.'); process.exit(2); }
}
