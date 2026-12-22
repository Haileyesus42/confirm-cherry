import { t, getLang, setLang } from './i18n.js';
import { h, api, money, birr, session, live, announce, unlockAudio, keepAwake, toast, itemsText, statusText, langButton, hhmm } from './common.js';

const root = document.getElementById('app');
const S = {
  me: null, products: [], cart: new Map(), stage: 'build', order: null, recent: [], unmatched: [],
  tagging: null, connected: false, pollTimer: null, paidTimer: null, busy: false,
};

setLang(getLang());
start();

async function start() {
  S.me = await session(root);
  S.products = (await api('/api/products')).products;
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  keepAwake();
  live(onLive, (ok) => { S.connected = ok; if (ok) refresh(); render(); });
  await refresh();
}

async function refresh() {
  const [o, p] = await Promise.all([api('/api/orders'), api('/api/payments/unmatched')]).catch(() => [null, null]);
  if (o) S.recent = o.orders;
  if (p) S.unmatched = p.payments;
  if (S.stage === 'waiting' && S.order) {
    const fresh = (await api(`/api/orders/${S.order.id}`).catch(() => null))?.order;
    if (fresh && fresh.status !== 'awaiting') return showResult(fresh);
  }
  render();
}

async function reloadProducts() {
  S.products = (await api('/api/products')).products;
  // Drop cart lines for items the owner just hid
  for (const id of [...S.cart.keys()]) if (!S.products.find((p) => p.id === id)) S.cart.delete(id);
  toast(t().productsUpdated);
  render();
}

function onLive(e) {
  if (e.type === 'products_changed') { reloadProducts().catch(() => {}); return; }
  if (S.stage === 'waiting' && S.order && e.orderId === S.order.id && e.type === 'order_paid') {
    api(`/api/orders/${S.order.id}`).then((r) => showResult(r.order));
    return;
  }
  if (e.type === 'order_paid' && e.method === 'digital' && e.orderId && e.orderId !== S.order?.id) {
    toast(t().otherPaid(e.orderNo, birr(e.total)));
  }
  if (e.type === 'payment_unmatched') announce(t().sayPaid(birr(e.amount)), 'paid');
  refresh();
}

function cartLines() {
  return S.products.filter((p) => S.cart.get(p.id)).map((p) => ({ p, qty: S.cart.get(p.id) }));
}
function cartTotal() {
  return cartLines().reduce((s, l) => s + l.p.price * l.qty, 0);
}
function cartItems() {
  return cartLines().map((l) => ({ productId: l.p.id, qty: l.qty }));
}
function pname(p) {
  return getLang() === 'am' ? p.name_am : p.name_en;
}

async function act(fn) {
  if (S.busy) return;
  S.busy = true;
  render();
  try { await fn(); } catch (e) { toast(e.message, 4500); } finally { S.busy = false; render(); }
}

function charge() {
  act(async () => {
    const { order } = await api('/api/orders', { method: 'POST', body: { items: cartItems(), method: 'digital' } });
    S.order = order;
    S.stage = 'waiting';
    clearInterval(S.pollTimer);
    // Backup in case live updates drop: ask the server every 3 s.
    S.pollTimer = setInterval(async () => {
      if (S.stage !== 'waiting') return clearInterval(S.pollTimer);
      const r = await api(`/api/orders/${S.order.id}/check`, { method: 'POST', body: {} }).catch(() => null);
      if (r && r.order.status !== 'awaiting') showResult(r.order);
    }, 3000);
  });
}

function payCash() {
  act(async () => {
    const { order } = await api('/api/orders', { method: 'POST', body: { items: cartItems(), method: 'cash' } });
    showResult(order);
  });
}

function cashInstead() {
  act(async () => showResult((await api(`/api/orders/${S.order.id}/cash`, { method: 'POST', body: {} })).order));
}

function cancelOrder() {
  const input = h('input', { type: 'text', maxlength: '200', 'aria-label': t().cancelReason });
  const dlg = h('dialog', {},
    h('form', { method: 'dialog', onsubmit: (ev) => {
      ev.preventDefault();
      const reason = input.value.trim();
      if (!reason) { input.focus(); return; }
      dlg.close();
      act(async () => {
        await api(`/api/orders/${S.order.id}/cancel`, { method: 'POST', body: { reason } });
        clearInterval(S.pollTimer);
        S.order = null; S.stage = 'build'; S.cart.clear();
        await refresh();
      });
    } },
      h('label', { style: 'font-weight:600' }, t().cancelReason, input),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn grow', onclick: () => dlg.close() }, t().back),
        h('button', { type: 'submit', class: 'btn grow dark' }, t().cancelConfirm))));
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  input.focus();
}

function demoPay() {
  act(() => api(`/api/demo/pay/${S.order.id}`, { method: 'POST', body: {} }));
}

function attachToPayment() {
  act(async () => {
    const order = (await api(`/api/payments/${S.tagging.id}/tag`, { method: 'POST', body: { items: cartItems() } })).order;
    S.tagging = null;
    S.cart.clear();
    toast(`#${order.no} · ${money(order.total)} ✓`);
    await refresh();
  });
}

function showResult(order) {
  if (S.stage === 'paid' && S.order?.id === order.id) return; // live update and backup check can both arrive
  clearInterval(S.pollTimer);
  S.order = order;
  if (order.status === 'cancelled') { S.stage = 'build'; S.order = null; refresh(); return; }
  S.stage = 'paid';
  S.cart.clear();
  const digital = order.method === 'digital';
  announce(digital ? t().sayPaid(birr(order.total)) : t().sayCash(birr(order.total)), digital ? 'paid' : 'cash');
  clearTimeout(S.paidTimer);
  S.paidTimer = setTimeout(next, 12000);
  refresh();
}

function next() {
  clearTimeout(S.paidTimer);
  S.stage = 'build';
  S.order = null;
  render();
}

async function logout() {
  if (S.cart.size && !confirm(t().logoutConfirm)) return;
  try { await api('/api/logout', { method: 'POST', body: {} }); } catch { /* already logged out */ }
  location.reload();
}

// ---------- views ----------
function render() {
  const T = t();
  const header = h('div', { class: 'top' },
    h('div', {}, h('h1', {}, S.me.config.business), h('div', { class: 'sub' }, `${S.me.staff.name}`,
      S.stage === 'build' && !S.tagging ? [' · ', h('button', { class: 'link inline', type: 'button', onclick: logout }, T.logout)] : null)),
    h('div', { style: 'display:flex;gap:8px;align-items:center' },
      h('span', { class: S.connected ? 'pill' : 'pill off', role: 'status' }, h('span', { class: 'dot' }), S.connected ? T.listening : T.offline),
      langButton(render)));
  const view = S.stage === 'waiting' ? waitingView() : S.stage === 'paid' ? paidView() : buildView();
  root.replaceChildren(h('div', { class: 'wrap' }, header, view));
}

function buildView() {
  const T = t();
  const total = cartTotal();
  const lines = cartLines();
  const parts = [];

  if (S.tagging) {
    parts.push(h('div', { class: 'banner' }, T.taggingFor(birr(S.tagging.amount), S.tagging.payer),
      h('button', { class: 'btn', type: 'button', onclick: () => { S.tagging = null; S.cart.clear(); render(); } }, T.cancelTag)));
  } else if (S.unmatched.length) {
    const sum = S.unmatched.reduce((s, p) => s + p.amount, 0);
    parts.push(h('div', { class: 'banner' }, T.untaggedBanner(S.unmatched.length, birr(sum)),
      h('button', { class: 'btn', type: 'button', onclick: () => { S.tagging = S.unmatched[0]; S.cart.clear(); render(); } }, T.tagItems)));
  }

  parts.push(h('div', { class: 'grid' }, ...S.products.map((p) => h('button', {
    class: 'product', type: 'button', 'aria-label': `${pname(p)}, ${money(p.price)}`,
    onclick: () => { S.cart.set(p.id, (S.cart.get(p.id) || 0) + 1); render(); },
  }, h('span', { class: 'name' }, pname(p)), h('span', { class: 'price' }, money(p.price)),
  S.cart.get(p.id) ? h('span', { class: 'badge' }, S.cart.get(p.id)) : null))));

  parts.push(h('div', { class: 'card', style: 'flex:1' },
    h('div', { class: 'row' }, h('strong', {}, T.order), lines.length ? h('button', { class: 'link', type: 'button', onclick: () => { S.cart.clear(); render(); } }, T.clear) : null),
    lines.length === 0 ? h('div', { class: 'muted' }, T.emptyCart) : lines.map((l) => h('div', { class: 'cart-line' },
      h('span', {}, `${pname(l.p)} ×${l.qty}`),
      h('span', { style: 'display:flex;gap:10px;align-items:center' }, h('strong', {}, money(l.p.price * l.qty)),
        h('button', { class: 'minus', type: 'button', 'aria-label': `− ${pname(l.p)}`, onclick: () => { const q = l.qty - 1; if (q) S.cart.set(l.p.id, q); else S.cart.delete(l.p.id); render(); } }, '−')))),
    S.recent.length ? h('div', { class: 'sep', style: 'margin-top:auto;display:flex;flex-direction:column;gap:6px' },
      h('span', { class: 'label' }, T.earlier),
      ...S.recent.slice(0, 4).map((o) => {
        const st = statusText(o);
        return h('div', { class: 'row small' }, h('span', { class: 'ellipsis' }, `#${o.no} · ${hhmm(o.created_at)} · ${itemsText(o.items)}`), h('span', { class: st.cls, style: 'white-space:nowrap' }, `${st.text} · ${birr(o.total)}`));
      })) : null));

  parts.push(h('div', { class: 'total' }, h('span', { class: 'muted' }, T.total), h('span', { class: 'amount' }, money(total))));

  if (S.tagging) {
    const ok = total === S.tagging.amount;
    parts.push(h('div', { class: 'muted small', style: 'text-align:center' }, T.mustEqual(birr(S.tagging.amount))));
    parts.push(h('button', { class: 'btn primary', type: 'button', disabled: !ok || S.busy, onclick: attachToPayment }, T.attach));
  } else {
    parts.push(h('div', { class: 'actions' },
      h('button', { class: 'btn grow', type: 'button', disabled: !total || S.busy, onclick: payCash }, T.cash),
      h('button', { class: 'btn primary grow2', type: 'button', disabled: !total || S.busy, onclick: charge }, T.showQr)));
  }
  return parts;
}

function qrSvg(text) {
  /* global qrcode */
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const wrap = h('div', { class: 'qr', role: 'img', 'aria-label': 'QR code' });
  // The SVG is generated locally from our own URL; it contains no user text.
  wrap.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  return wrap;
}

function waitingView() {
  const T = t();
  const o = S.order;
  const sp = o.staticPay;
  return [
    h('div', { class: 'card waiting' },
      h('span', { class: 'muted', style: 'font-weight:600' }, `${sp ? T.staticPay : T.scanToPay} · ${T.order} #${o.no}`),
      o.checkout_url ? qrSvg(o.checkout_url) : sp?.qrText ? qrSvg(sp.qrText) : null,
      sp?.telebirrNumber ? h('div', { style: 'font-size:28px;font-weight:800' }, sp.telebirrNumber) : null,
      h('div', { class: 'big' }, money(o.total)),
      h('div', { class: 'muted' }, itemsText(o.items)),
      h('div', { class: 'pill pulse', role: 'status' }, h('span', { class: 'dot' }), T.waitingConfirm)),
    S.me.config.gateway === 'mock' ? h('button', { class: 'btn dark', type: 'button', disabled: S.busy, onclick: demoPay }, T.demoPay) : null,
    o.tx_ref ? h('button', { class: 'btn', type: 'button', disabled: S.busy, onclick: () => act(async () => { const r = await api(`/api/orders/${o.id}/check`, { method: 'POST', body: {} }); if (r.order.status !== 'awaiting') showResult(r.order); }) }, T.checkNow) : null,
    h('button', { class: 'btn', type: 'button', disabled: S.busy, onclick: cashInstead }, T.paidCashInstead),
    h('button', { class: 'btn danger', type: 'button', disabled: S.busy, onclick: cancelOrder }, T.cancelOrder),
  ];
}

function paidView() {
  const T = t();
  const o = S.order;
  const digital = o.method === 'digital';
  const pay = o.payment;
  const svg = h('span');
  svg.innerHTML = `<svg aria-hidden="true" width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="${digital ? '#0E7A4F' : '#374151'}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
  return h('div', { class: digital ? 'paid' : 'paid cash', role: 'status', 'aria-live': 'assertive' },
    h('div', { class: 'check' }, svg),
    h('div', { class: 'title' }, digital ? T.paidVerified : T.paidCash),
    h('div', { class: 'amount' }, money(o.total)),
    digital && pay ? h('div', {}, [pay.channel, pay.payer, pay.provider_ref].filter(Boolean).join(' · ')) : h('div', {}, `${T.recordedBy}: ${S.me.staff.name} · ${T.checkedAtClosing}`),
    h('div', { style: 'opacity:.9' }, `${T.order} #${o.no}${digital ? ' · ' + T.matchedAuto : ''} · ${itemsText(o.items)}`),
    h('button', { class: 'btn', type: 'button', onclick: next }, T.nextCustomer));
}
