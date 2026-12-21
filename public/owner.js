import { t, getLang, setLang } from './i18n.js';
import { h, api, money, birr, session, live, toast, itemsText, statusText, langButton, hhmm, addisToday } from './common.js';

const root = document.getElementById('app');
const S = { me: null, day: addisToday(), summary: null, recent: [], report: '', telegram: false, connected: false, timer: null };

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
    const [s, r] = await Promise.all([api(`/api/summary?day=${S.day}`), api(`/api/report?day=${S.day}&lang=${getLang()}`)]);
    S.summary = s.summary; S.recent = s.recent; S.report = r.text; S.telegram = r.telegram;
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

  root.replaceChildren(h('div', { class: 'wrap wide' }, header, hero, issues, cash, top, cashiers, recent, report,
    h('button', { class: 'link', type: 'button', onclick: async () => { await api('/api/logout', { method: 'POST', body: {} }); location.reload(); } }, T.logout)));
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
