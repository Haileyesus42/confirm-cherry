import { getLang, setLang, t } from './i18n.js';

// Build DOM safely: text is always set with textContent (payer names come from SMS/gateways and are untrusted).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function birr(santim) {
  const v = santim / 100;
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function money(santim) {
  return `${birr(santim)} ${t().birr}`;
}

export function hhmm(iso) {
  // Addis Ababa = UTC+3, international 24h clock
  return new Date(new Date(iso).getTime() + 3 * 3600000).toISOString().slice(11, 16);
}

export function addisToday() {
  return new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login' && path !== '/api/me') {
    // Logged out elsewhere (PIN reset, account disabled): go back to the PIN screen.
    location.reload();
  }
  if (!res.ok) {
    const err = new Error(data.message || `Error ${res.status}`);
    err.status = res.status;
    err.code = data.error;
    throw err;
  }
  return data;
}

export function toast(msg, ms = 3000) {
  const el = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

// PIN pad login. Resolves with { staff, config } once logged in.
export function loginScreen(root, { role } = {}) {
  return new Promise((resolve) => {
    let pin = '';
    const dots = h('div', { class: 'dots', 'aria-hidden': 'true' });
    const err = h('div', { class: 'err', role: 'alert' });
    const draw = () => {
      dots.replaceChildren(...Array.from({ length: Math.max(4, pin.length) }, (_, i) => h('span', { class: i < pin.length ? 'on' : '' })));
    };
    const submit = async () => {
      if (pin.length < 4) return;
      try {
        await api('/api/login', { method: 'POST', body: { pin } });
        const me = await api('/api/me');
        if (role === 'owner' && me.staff.role !== 'owner') { err.textContent = t().wrongPin; pin = ''; draw(); await api('/api/logout', { method: 'POST', body: {} }); return; }
        resolve(me);
      } catch (e) {
        err.textContent = e.status === 429 ? e.message : t().wrongPin;
        pin = '';
        draw();
      }
    };
    const key = (k) => h('button', { type: 'button', 'aria-label': k === '⌫' ? 'Delete' : k === '✓' ? 'OK' : k, onclick: () => {
      if (k === '⌫') pin = pin.slice(0, -1);
      else if (k === '✓') return submit();
      else if (pin.length < 8) pin += k;
      err.textContent = '';
      draw();
    } }, k);
    root.replaceChildren(h('div', { class: 'pin' },
      langButton(() => loginScreen(root, { role }).then(resolve)),
      h('h1', { style: 'margin:0;font-size:22px' }, t().enterPin),
      dots, err,
      h('div', { class: 'keys' }, ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'].map(key)),
    ));
    draw();
  });
}

export async function session(root, opts) {
  try {
    return await api('/api/me');
  } catch (e) {
    if (e.status === 401) return loginScreen(root, opts);
    throw e;
  }
}

export function langButton(onChange) {
  return h('button', { class: 'lang', type: 'button', onclick: () => { setLang(getLang() === 'am' ? 'en' : 'am'); onChange(); } }, t().langBtn);
}

// Live updates with automatic reconnect. onChange(event) for each change; onStatus(true/false).
export function live(onChange, onStatus) {
  let es;
  const connect = () => {
    es = new EventSource('/api/stream');
    es.addEventListener('open', () => onStatus?.(true));
    es.addEventListener('logout', () => { es.close(); location.reload(); });
    es.addEventListener('change', (e) => { try { onChange(JSON.parse(e.data)); } catch { /* ignore */ } });
    es.addEventListener('error', () => { onStatus?.(false); });
  };
  connect();
  return () => es.close();
}

// Sound + voice for "paid". Amharic voices are rare on phones, so Amharic falls back to the chime.
let audioCtx;
export function unlockAudio() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* no audio */ }
}

export function announce(text, kind = 'paid') {
  try {
    unlockAudio();
    const notes = kind === 'paid' ? [880, 1320] : [520, 520];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      o.connect(g); g.connect(audioCtx.destination);
      const t0 = audioCtx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
      o.start(t0); o.stop(t0 + 0.3);
    });
  } catch { /* no audio */ }
  try {
    const lang = getLang();
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang?.toLowerCase().startsWith(lang === 'am' ? 'am' : 'en'));
    if (!voice && lang === 'am') return;
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || 'en-US';
    setTimeout(() => speechSynthesis.speak(u), 450);
  } catch { /* no speech */ }
}

export async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') { try { await navigator.wakeLock?.request('screen'); } catch { /* ignore */ } }
  });
}

export function itemsText(items) {
  const L = getLang();
  return items.map((i) => `${L === 'am' ? i.name_am : i.name_en} ×${i.qty}`).join(L === 'am' ? '፣ ' : ', ');
}

export function statusText(o) {
  const T = t();
  if (o.status === 'awaiting') return { text: T.statusAwaiting, cls: 'muted' };
  if (o.status === 'cancelled') return { text: T.statusCancelled, cls: 'bad' };
  if (o.method === 'cash') return { text: T.statusCash, cls: 'cash' };
  return { text: T.statusDigital, cls: 'ok' };
}

// Let the phone install this as an app (home-screen icon, full screen).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
