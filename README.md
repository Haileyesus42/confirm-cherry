# Kiosk Pay

Verified payments for kiosks, bakeries and small shops in Ethiopia. The cashier taps items, the customer pays, and the cashier's phone says **"Paid, 35 birr"** only when the payment is confirmed by the payment provider. Screenshots stop working as proof, and the daily audit happens automatically.

- **Cashier screen** (`/cashier`): product buttons, QR code for each order, a live "Paid · Verified" screen with a chime, one-tap cash, cancel with a required reason, and "pay first, add items after".
- **Products** (owner screen → Products tab): add items, change English/Amharic names and prices, reorder, hide or show. Cashier phones update instantly; past sales keep the price they were sold at, and every change is in the audit log.
- **Staff** (owner screen → Staff tab): add cashiers or co-owners, each with their own PIN, so every sale shows who made it. Rename, change role, reset PIN, or turn someone off. Turning someone off (or resetting their PIN) logs them out at once, even a phone left open. Their past sales stay in the records. Easy PINs like 1111 or 1234 are refused, no two people can share a PIN, the owner can't lock themselves out, and there is always at least one owner. Turning someone back on needs a new PIN. Every change is in the audit log.
- **Owner screen** (`/owner`): today's money (verified digital vs. cash), a list of things that need attention, cash count at closing, top items, sales by cashier, and a daily report you can send to Telegram.
- **Amharic and English**, switchable on every screen (Amharic is the default).
- **Tamper-proof records**: the database itself refuses to delete or rewrite orders, payments and the audit log.

> Status: working prototype. It has not been used with real money yet. See "Before real use" below.

## Try it in 1 minute (no Chapa account needed)

Needs Node.js 22.13 or newer.

```bash
npm install
```

```bash
npm run demo
```

Open http://localhost:3000/cashier (PIN **1111** for Meron, **2222** for Dawit) and http://localhost:3000/owner (PIN **9999**). Demo mode keeps everything in memory and uses a pretend Chapa: press **"Demo: payment arrives"** on the waiting screen, or scan the QR code with a phone on the same network to see the test checkout page.

To try a payment that arrives before any items are entered (personal Telebirr number):

```bash
curl -X POST localhost:3000/api/sms -H 'Content-Type: application/json' -H 'X-Device-Token: demo-device' -d '{"from":"127","text":"You have received ETB 35.00 from Abebe Kebede (2519****1234). Your transaction number is CLK7QW2E9R."}'
```

## Install on your phone

The cashier and owner screens install like apps, with their own icon, full screen and no browser bar. A phone needs a running Kiosk Pay server to talk to. There are two ways to do this:

### A. Everything on one Android phone (simplest to try)

1. Install **Termux** from F-Droid (https://f-droid.org/packages/com.termux/) or from its GitHub releases. The old Play Store version is out of date.
2. Open Termux and run these one at a time:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs-lts git
   git clone https://github.com/Haileyesus42/confirm-cherry.git
   cd confirm-cherry
   npm install
   termux-wake-lock
   npm run demo
   ```
   `termux-wake-lock` stops Android from putting the server to sleep. `npm run demo` uses practice data that is wiped when it stops. For real use, run `npm start`, which saves to `data/kiosk.db` and prints your owner PIN the first time.
3. Leave Termux running. Open **Chrome** and go to `http://localhost:3000/cashier`.
4. Tap **⋮ → Install app** (or **Add to Home screen**). Do the same for `http://localhost:3000/owner` to get a separate Owner icon.

Next time, open Termux, run `cd confirm-cherry && npm start`, then tap the icon. To get updates, run `git pull` in that folder.

### B. Server on a computer at the shop, phones on the same Wi-Fi

Run `npm start` on the computer. It prints an address like `http://192.168.1.20:3000/cashier`. Open that on each phone and choose **Add to Home screen** (Android: Chrome ⋮ menu; iPhone: Safari Share button). Over plain `http` on Wi-Fi, the icon opens in the browser rather than full screen, and the keep-screen-on feature doesn't work. A full install needs `https`, so for real use put the server online with https.

## How a payment is confirmed

```
Cashier taps items ──► server prices them from its own product list (never trusts the phone)
        │
        ▼
Order created ──► Chapa "initialize" ──► QR code with the checkout link
        │
Customer scans, picks Telebirr / CBE Birr / card, enters PIN
        │
        ├─► Chapa webhook (signature checked) ─┐
        ├─► cashier screen asks every 3 s ─────┼─► Chapa "verify" API says success,
        └─► server asks every 2 s ─────────────┘   amount and currency match
                                                      │
                                                      ▼
                                   order marked paid, cashier hears "Paid"
```

A webhook alone never marks anything paid: it only tells the server to ask Chapa's verify API. That protects against forged webhooks.

Problems are never silently accepted. They go to the owner's "Needs your attention" list: underpaid, paid after the order was cancelled, paid twice, unknown reference, orders left unpaid, cancellations, untagged payments and cash drawer differences.

## Two ways to take payments

| | **Chapa merchant account** (`GATEWAY=chapa`) | **Personal Telebirr number** (`GATEWAY=none`) |
|---|---|---|
| Who | Registered businesses | Informal kiosks |
| How it's confirmed | Chapa verify API, exact match by order reference | Telebirr SMS forwarded from the owner's Android phone, matched by amount and time |
| Strength | Strong | Good (catches fake screenshots; weaker against forged SMS) |
| Matching | Always exact | Oldest waiting order with the same amount in the last 10 minutes; otherwise "payment with no items" for the cashier to tag |

### Set up Chapa

1. Create a Chapa account and copy your **test** secret key (`CHASECK_TEST-...`).
2. `cp .env.example .env` and set `GATEWAY=chapa`, `CHAPA_SECRET_KEY`, `PUBLIC_URL` (must be reachable from the internet over https).
3. In the Chapa dashboard, set the webhook URL to `<PUBLIC_URL>/webhooks/chapa` and a secret hash; put the same secret in `CHAPA_WEBHOOK_SECRET`.
4. `npm start`. The first run prints the owner PIN (or set `OWNER_PIN`).

### Check your Chapa key and real timings (on your own computer)

```bash
CHAPA_SECRET_KEY=CHASECK_TEST-your-key npm run chapa-check
```

It checks that Chapa accepts the key, creates a 10 birr test checkout and prints the link. Open it on your phone and pay with Chapa's test details. It then reports how many seconds confirmation took and which fields Chapa returned. A live key is refused unless you add `--live-ok`.

The server also checks the key at startup and prints a clear warning if Chapa rejects it.
If your network needs an HTTPS proxy, run Node with `NODE_USE_ENV_PROXY=1` (Node's built-in fetch ignores `HTTPS_PROXY` otherwise).

### Set up SMS mode (personal Telebirr)

1. Set `GATEWAY=none`, `TELEBIRR_MERCHANT_NUMBER`, a long random `SMS_DEVICE_TOKEN`, and `SMS_ALLOWED_SENDERS` to Telebirr's real SMS sender ID.
2. On the owner's Android phone, install an SMS-forwarder app that can POST incoming messages to a URL. Point it at `<PUBLIC_URL>/api/sms` with header `X-Device-Token: <token>` and a JSON body like `{"from": "<sender>", "text": "<message>", "receivedAt": "<time>"}`.
3. The parser in `src/sms.js` is tested against a real Telebirr "You have received ETB … Your transaction number is …" message, plus the bank-to-Telebirr format. It reads the payment amount (never the balance), transaction number, payer, and the time printed in the SMS. Outgoing payments, promos and messages without a transaction number are ignored. If Telebirr changes its wording, unreadable money messages are logged as `sms_unparsed`, and you can add patterns in `data/sms-patterns.json` without changing code (format described in `src/sms.js`).
4. Amharic-language Telebirr messages are supported on a best-effort basis only: no real Amharic sample has been tested yet.

## Daily report on Telegram

Create a bot with @BotFather, put the token in `TELEGRAM_BOT_TOKEN`, the owner's chat ID in `TELEGRAM_CHAT_ID`, and optionally `REPORT_SEND_AT=21:00` (Addis Ababa time) for an automatic report. The owner screen also has a "Send to Telegram" button.

## Before real use

- Test with Chapa's **test key** first, then a few small live payments (1–5 birr), and compare the timings you see.
- Chapa field names were taken from Chapa's own open-source tools (chapa-cli, WooCommerce plugin) because their docs site couldn't be reached while building this. Payer name and payment channel are treated as optional. Check them against a real verify response.
- Replace the sample SMS patterns with real Telebirr messages.
- Change the first owner PIN (Staff tab → Reset PIN) and give each cashier their own.
- Have a native speaker review the Amharic text in `public/i18n.js`.
- Run behind https (for example a reverse proxy), set `COOKIE_SECURE=1`, and back up `data/kiosk.db`.
- Get legal advice on your setup. Taking payments for your own shop is different from holding money for others.

## Development

```bash
npm test
```

No database server or build step: Node's built-in SQLite and plain JavaScript modules. The only dependency is `qrcode-generator` for drawing QR codes.

```
src/server.js        HTTP routes, auth, live updates (server-sent events), webhooks
src/ledger.js        orders, payments, matching, exceptions, reports
src/db.js            schema and the rules that make records tamper-proof
src/payments.js      starts checkouts, confirms payments (webhook, polling, manual check)
src/gateways/        Chapa and the pretend Chapa used in demo mode and tests
src/sms.js           Telebirr SMS parser
src/telegram.js      daily report
public/              cashier and owner web apps (English/Amharic)
```
