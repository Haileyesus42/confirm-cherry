// Kiosk Pay service worker: lets the phone install the app. It never caches
// sales data: everything comes live from the server. If the server can't be
// reached, pages show a short offline notice instead of the browser's error.
const OFFLINE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kiosk Pay</title><style>body{font-family:system-ui,sans-serif;background:#F4F4F2;color:#1B2420;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;margin:0;padding:24px}
button{font:inherit;font-weight:700;background:#0E7A4F;color:#fff;border:0;border-radius:12px;padding:14px 28px;margin-top:16px}</style></head>
<body><div><h1>ሰርቨሩ አልተገኘም</h1><p>Can't reach the Kiosk Pay server.<br>Check that it is running and you are on the same Wi-Fi.</p>
<button onclick="location.reload()">እንደገና ሞክር · Try again</button></div></body></html>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // API calls, live updates etc. go straight to the network
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
