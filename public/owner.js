import { t, getLang, setLang } from './i18n.js';
import { h, api, money, birr, session, live, toast, itemsText, statusText, langButton, hhmm, addisToday } from './common.js';

const root = document.getElementById('app');
const S = { me: null, day: addisToday(), summary: null, recent: [], report: '', telegram: false, connected: false, timer: null, tab: 'today', products: [], staff: [] };

setLang(getLang());
start();

async function start() {
  S.me = await session(root, { role: 'owner' });
  if (S.me.staff.role !== 'owner') {
    await api('/api/logout', { method: 'POST', body: {} });
    S.me = await session(root, { role: 'owner' });
  }
  live((e) => { if (!e.day || e.day === S.day) scheduleRefresh(); }, (ok) => { S.connected = ok; if (ok) refresh(); else render(); });
  await refresh();
}

function scheduleRefresh() {
  clearTimeout(S.timer);
  S.timer = setTimeout(refresh, 300);
}

async function refresh() {
  try {
    const [s, r, p, st] = await Promise.all([api(`/api/summary?day=${S.day}`), api(`/api/report?day=${S.day}&lang=${getLang()}`), api('/api/products/all'), api('/api/staff')]);
    S.summary = s.summary; S.recent = s.recent; S.report = r.text; S.telegram = r.telegram; S.products = p.products; S.staff = st.staff;
  } catch (e) { toast(e.message); }
  render();
}

async function review(key) {
  try { await api('/api/review', { method: 'POST', body: { key } }); await refresh(); } catch (e) { toast(e.message); }
}

function render() {
  if (!S.summary) return;
  const T = t();
  const s = S.summary;
  const isToday = S.day === addisToday();

  const dayInput = h('input', { type: 'date', value: S.day, max: addisToday(), 'aria-label': T.day, class: 'lang', onchange: (e) => { if (e.target.value) { S.day = e.target.value; refresh(); } } });

  const header = h('div', { class: 'top' },
    h('div', {}, h('div', { class: 'sub' }, T.owner), h('h1', {}, `${s.business} · ${isToday ? T.today : S.day}`)),
    h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end' },
      isToday ? h('span', { class: S.connected ? 'pill' : 'pill off' }, h('span', { class: 'dot' }), S.connected ? T.live : T.offline) : null,
      dayInput, langButton(refresh)));

  const hero = h('section', { class: 'hero' },
    h('div', {}, h('div', { class: 's' }, T.receivedSoFar(s.orders)), h('div', { class: 'big' }, money(s.received))),
    h('div', { class: 'split' },
      h('div', { class: 'box' }, h('span', { class: 'k g' }, T.verifiedDigital), h('span', { class: 'v' }, money(s.digital.amount)),
        h('span', { class: 's' }, `${s.digital.count} ${T.payments} · ${s.digital.matchedCount} ${T.autoMatched}`)),
      h('div', { class: 'box' }, h('span', { class: 'k' }, T.cashEntered), h('span', { class: 'v' }, money(s.cash.entered)),
        h('span', { class: 's' }, `${s.cash.count} ${T.sales}`))));

  const issues = h('section', { class: 'card' },
    h('div', { class: 'row' }, h('h2', {}, T.attention), h('span', { class: s.openIssues ? 'count' : 'count zero' }, `${s.openIssues} ${T.open}`)),
    s.issues.length === 0 ? h('div', { class: 'muted' }, T.nothingToReview) : s.issues.map(issueRow));

  const cashInput = h('input', { type: 'text', inputmode: 'decimal', placeholder: T.countedPlaceholder, 'aria-label': T.cashCount });
  const cash = h('section', { class: 'card' },
    h('h2', {}, T.cashCount),
    s.cash.counted !== null ? h('div', { class: 'row small' }, h('span', {}, `${T.counted}: ${money(s.cash.counted)} · ${hhmm(s.cash.countedAt)}`),
      h('span', { class: s.cash.diff === 0 ? 'ok' : 'bad' }, `${T.diff}: ${s.cash.diff >= 0 ? '+' : '−'}${birr(Math.abs(s.cash.diff))}`)) : null,
    isToday ? h('form', { class: 'field', onsubmit: async (e) => {
      e.preventDefault();
      try { await api('/api/cash-count', { method: 'POST', body: { amount: cashInput.value } }); cashInput.value = ''; await refresh(); } catch (err) { toast(err.message); }
    } }, cashInput, h('button', { class: 'btn small primary', type: 'submit' }, T.save)) : null);

  const max = Math.max(1, ...s.topItems.map((i) => i.qty));
  const top = h('section', { class: 'card' }, h('h2', {}, T.topItems),
    ...s.topItems.map((i) => h('div', { style: 'display:flex;flex-direction:column;gap:5px' },
      h('div', { class: 'row small' }, h('span', {}, getLang() === 'am' ? i.name_am : i.name_en), h('span', { class: 'muted' }, `${i.qty} ${T.sold} · ${money(i.amount)}`)),
      h('div', { class: 'bar' }, h('div', { style: `width:${Math.round((i.qty / max) * 100)}%` })))));

  const cashiers = h('section', { class: 'card' }, h('h2', {}, T.byCashier),
    ...s.byCashier.map((c) => h('div', { class: 'sep' }, h('div', { style: 'font-weight:600' }, c.name),
      h('div', { class: 'muted small' }, `${c.orders} ${T.ordersWord} · ${money(c.amount)} · ${c.cash_orders} ${T.cash} · ${c.cancelled} ${T.cancelledWord}`))));

  const recent = h('section', { class: 'card' }, h('h2', {}, T.recent),
    ...S.recent.map((o) => {
      const st = statusText(o);
      return h('div', { class: 'row small sep' },
        h('span', { class: 'ellipsis' }, `#${o.no} · ${hhmm(o.created_at)} · ${o.cashier_name} · ${itemsText(o.items)}`),
        h('span', { class: st.cls, style: 'white-space:nowrap' }, `${st.text} · ${birr(o.total)}`));
    }));

  const report = h('section', { class: 'card' }, h('h2', {}, T.report), h('pre', { class: 'report' }, S.report),
    S.telegram ? h('button', { class: 'btn primary', type: 'button', onclick: async () => {
      try { await api('/api/report/send', { method: 'POST', body: { day: S.day, lang: getLang() } }); toast(T.sent); } catch (e) { toast(e.message, 5000); }
    } }, T.sendTelegram) : h('div', { class: 'muted small' }, T.telegramOff));

  const tabs = h('div', { class: 'tabs', role: 'tablist' },
    ...[['today', T.tabToday], ['products', T.tabProducts], ['staff', T.tabStaff]].map(([id, label]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': S.tab === id ? 'true' : 'false', class: S.tab === id ? 'tab on' : 'tab',
      onclick: () => { S.tab = id; render(); },
    }, label)));
  const body = S.tab === 'products' ? productsView() : S.tab === 'staff' ? staffView() : [hero, issues, cash, top, cashiers, recent, report];
  root.replaceChildren(h('div', { class: 'wrap wide' }, header, tabs, ...body,
    h('button', { class: 'link', type: 'button', onclick: async () => { await api('/api/logout', { method: 'POST', body: {} }); location.reload(); } }, T.logout)));
}

// ---------- products ----------
function productsView() {
  const T = t();
  const list = S.products;
  const move = async (i, dir) => {
    const ids = list.map((p) => p.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { S.products = (await api('/api/products/order', { method: 'POST', body: { ids } })).products; render(); } catch (e) { toast(e.message); }
  };
  const toggle = async (p) => {
    try {
      await api(`/api/products/${p.id}`, { method: 'POST', body: { name_en: p.name_en, name_am: p.name_am, price: birr(p.price).replace(/,/g, ''), active: !p.active } });
      await refresh();
    } catch (e) { toast(e.message); }
  };
  const iconBtn = (label, text, onclick, disabled) => h('button', { class: 'btn small icon', type: 'button', 'aria-label': label, title: label, disabled, onclick }, text);
  return [
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, T.tabProducts), h('button', { class: 'btn small primary', type: 'button', onclick: () => productDialog(null) }, `+ ${T.addProduct}`)),
      h('div', { class: 'muted small' }, T.productsHint),
      list.length === 0 ? h('div', { class: 'muted' }, T.noProducts) : null,
      ...list.map((p, i) => h('div', { class: p.active ? 'prod-row sep' : 'prod-row sep off' },
        h('div', { class: 'body' },
          h('span', { class: 't' }, getLang() === 'am' ? p.name_am : p.name_en),
          h('span', { class: 'muted small' }, `${getLang() === 'am' ? p.name_en : p.name_am} · ${money(p.price)}${p.active ? '' : ' · ' + T.hiddenLabel}`)),
        h('div', { class: 'prod-actions' },
          iconBtn(`${T.moveUp}: ${p.name_en}`, '↑', () => move(i, -1), i === 0),
          iconBtn(`${T.moveDown}: ${p.name_en}`, '↓', () => move(i, 1), i === list.length - 1),
          h('button', { class: 'btn small', type: 'button', onclick: () => productDialog(p) }, T.edit),
          h('button', { class: 'btn small', type: 'button', onclick: () => toggle(p) }, p.active ? T.hide : T.show))))),
  ];
}

function productDialog(p) {
  const T = t();
  const field = (label, attrs) => {
    const input = h('input', { type: 'text', ...attrs });
    return { input, el: h('label', { class: 'form-field' }, h('span', {}, label), input) };
  };
  const en = field(T.nameEn, { maxlength: '40', value: p?.name_en || '', required: true, autocomplete: 'off' });
  const am = field(T.nameAm, { maxlength: '40', value: p?.name_am || '', lang: 'am', autocomplete: 'off' });
  const price = field(T.priceBirr, { inputmode: 'decimal', value: p ? birr(p.price).replace(/,/g, '') : '', required: true, pattern: '[0-9]+([.][0-9]{1,2})?', autocomplete: 'off' });
  const err = h('div', { class: 'err', role: 'alert' });
  const dlg = h('dialog', { 'aria-label': p ? T.editProduct : T.addProduct },
    h('form', { onsubmit: async (ev) => {
      ev.preventDefault();
      const body = { name_en: en.input.value, name_am: am.input.value, price: price.input.value.trim() };
      try {
        await api(p ? `/api/products/${p.id}` : '/api/products', { method: 'POST', body: p ? { ...body, active: p.active } : body });
        dlg.close();
        await refresh();
        toast(T.saved);
      } catch (e) { err.textContent = e.message; }
    } },
      h('h2', { style: 'margin:0 0 6px;font-size:18px' }, p ? T.editProduct : T.addProduct),
      en.el, am.el, price.el,
      p ? h('div', { class: 'muted small', style: 'margin-bottom:10px' }, T.priceHistoryNote) : null,
      err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn grow', onclick: () => dlg.close() }, T.back),
        h('button', { type: 'submit', class: 'btn grow primary' }, T.save))));
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  en.input.focus();
}

// ---------- staff ----------
const errText = (e) => t().errors[e.code] || e.message;

function lastLoginText(at) {
  const T = t();
  if (!at) return T.never;
  const day = new Date(Date.parse(at) + 3 * 3600e3).toISOString().slice(0, 10);
  return `${T.lastLogin}: ${day === addisToday() ? T.today : day} ${hhmm(at)}`;
}

function staffView() {
  const T = t();
  const toggle = async (p) => {
    if (!p.active) return pinDialog(p, { enabling: true });
    if (!confirm(T.confirmDisable(p.name))) return;
    try { await api(`/api/staff/${p.id}`, { method: 'POST', body: { active: false } }); await refresh(); } catch (e) { toast(errText(e)); }
  };
  return [
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('h2', {}, T.tabStaff), h('button', { class: 'btn small primary', type: 'button', onclick: () => staffDialog(null) }, `+ ${T.addPerson}`)),
      h('div', { class: 'muted small' }, T.staffHint),
      ...S.staff.map((p) => {
        const me = p.id === S.me.staff.id;
        return h('div', { class: p.active ? 'prod-row sep' : 'prod-row sep off' },
          h('div', { class: 'body' },
            h('span', {}, h('span', { class: 't' }, p.name), p.role === 'owner' ? h('span', { class: 'role-tag' }, T.roleOwnerShort) : null),
            h('span', { class: 'muted small' }, [p.role === 'owner' ? null : T.roleCashierShort, me ? T.you : null, p.active ? lastLoginText(p.lastLogin) : T.offLabel].filter(Boolean).join(' · '))),
          h('div', { class: 'prod-actions' },
            p.active ? h('button', { class: 'btn small', type: 'button', onclick: () => staffDialog(p) }, T.edit) : null,
            p.active ? h('button', { class: 'btn small', type: 'button', onclick: () => pinDialog(p) }, T.resetPin) : null,
            me ? null : h('button', { class: 'btn small', type: 'button', onclick: () => toggle(p) }, p.active ? T.disable : T.enable)));
      })),
  ];
}

function pinFields() {
  const T = t();
  const mk = (label) => {
    const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: '8', pattern: '[0-9]{4,8}', required: true });
    return { input, el: h('label', { class: 'form-field' }, h('span', {}, label), input) };
  };
  const a = mk(T.newPin), b = mk(T.confirmPin);
  return { els: [a.el, b.el], value: () => a.input.value, check: () => (a.input.value === b.input.value ? null : T.pinsDiffer), focus: () => a.input.focus() };
}

function dialog(title, fields, onSave) {
  const T = t();
  const err = h('div', { class: 'err', role: 'alert' });
  const dlg = h('dialog', { 'aria-label': title },
    h('form', { onsubmit: async (ev) => {
      ev.preventDefault();
      try { await onSave(); dlg.close(); } catch (e) { err.textContent = e.local || errText(e); }
    } },
      h('h2', { style: 'margin:0 0 6px;font-size:18px' }, title), ...fields, err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn grow', onclick: () => dlg.close() }, T.back),
        h('button', { type: 'submit', class: 'btn grow primary' }, T.save))));
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  return dlg;
}

function staffDialog(p) {
  const T = t();
  const name = h('input', { type: 'text', maxlength: '30', required: true, autocomplete: 'off', value: p?.name || '' });
  const role = h('select', {},
    h('option', { value: 'cashier' }, T.roleCashier),
    h('option', { value: 'owner' }, T.roleOwner));
  role.value = p?.role || 'cashier';
  if (p && p.id === S.me.staff.id) role.disabled = true;
  const pins = p ? null : pinFields();
  const fields = [
    h('label', { class: 'form-field' }, h('span', {}, T.name), name),
    h('label', { class: 'form-field' }, h('span', {}, T.role), role),
    ...(pins ? pins.els : []),
  ];
  dialog(p ? T.editPerson : T.addPerson, fields, async () => {
    if (pins) { const bad = pins.check(); if (bad) throw Object.assign(new Error(bad), { local: bad }); }
    const body = p ? { name: name.value, ...(role.disabled ? {} : { role: role.value }) } : { name: name.value, role: role.value, pin: pins.value() };
    await api(p ? `/api/staff/${p.id}` : '/api/staff', { method: 'POST', body });
    await refresh();
    toast(T.saved);
  });
  name.focus();
}

function pinDialog(p, { enabling = false } = {}) {
  const T = t();
  const pins = pinFields();
  const fields = [h('div', { class: 'muted small', style: 'margin-bottom:8px' }, enabling ? T.enableNeedsPin(p.name) : p.name), ...pins.els];
  dialog(enabling ? T.enable : T.resetPin, fields, async () => {
    const bad = pins.check(); if (bad) throw Object.assign(new Error(bad), { local: bad });
    if (enabling) await api(`/api/staff/${p.id}`, { method: 'POST', body: { active: true, pin: pins.value() } });
    else await api(`/api/staff/${p.id}/pin`, { method: 'POST', body: { pin: pins.value() } });
    await refresh();
    toast(enabling ? T.saved : T.pinResetDone(p.name));
  });
  pins.focus();
}

function issueRow(i) {
  const T = t();
  const amt = money(Math.abs(i.amount));
  const titleFn = T.issue[i.kind];
  const title = titleFn ? titleFn({ ...i, amt, absAmt: birr(Math.abs(i.amount)) }) : `${i.kind} · ${amt}`;
  const details = [
    i.at ? hhmm(i.at) : null,
    i.cashier,
    i.reason ? `“${i.reason}”` : null,
    i.payer,
    i.ref,
    i.trust === 'sms' ? T.smsTrust : null,
    i.kind === 'cash_diff' ? `${T.cashEntered}: ${birr(i.entered)} · ${T.counted}: ${birr(i.counted)}` : null,
  ].filter(Boolean).join(' · ');
  return h('div', { class: i.reviewed ? 'issue done' : 'issue' },
    h('span', { class: 'idot', 'aria-hidden': 'true' }),
    h('div', { class: 'body' }, h('span', { class: 't' }, title), h('span', { class: 'muted small' }, details)),
    i.reviewed ? h('span', { class: 'ok small' }, T.reviewed)
      : h('button', { class: 'btn small', type: 'button', onclick: () => review(i.key) }, T.review));
}
