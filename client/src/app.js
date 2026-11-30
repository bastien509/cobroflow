// CobroFlow web app: dashboard, today's collection list, account sheet (draft → approve → WhatsApp,
// understand reply, verify receipt), import (Excel/CSV/ledger photo), receipts, and the Hybrid Inspector.
import { ensureUser, loadRemoteConfig, settings } from './firebase.js';
import * as store from './store.js';
import * as AI from './ai.js';
import { preparePhoto } from './image.js';
import { readXlsx } from './xlsx.js';
import { SAMPLE_LABEL, receiptFile, receiptThumb } from './samples.js';

const thumbs = {};
import {
  ACTION_LABEL, FLAG_LABEL, INTENT_LABEL, POLICY, REASON_LABEL, STATUS_LABEL, TONES, VERDICT_LABEL, balance, canMessage, daysOverdue,
  fmtDate, fmtShort, guessColumns, metrics, money, moneyShort, parseCsv, parseMoney, parseCellDate, rowsToAccounts, statusOf, todayIso,
  todayList, waLink, addDays, findAmounts,
} from './rules.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

const ui = { view: 'home', filter: 'open', q: '', mode: 'smart', device: 'unknown', deviceImg: 'unknown', importPreview: null, receipt: null };
try { ui.mode = localStorage.getItem('cobroflow-mode') || 'smart'; } catch { /* default */ }

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}

const SRC_LABEL = { on_device: 'Gemini Nano · en tu equipo', in_cloud: 'Gemini · nube', rules: 'Reglas locales', template: 'Plantilla local', failed: 'Falló' };
const srcChip = (s, extra = '') => `<span class="src ${esc(s)}">${esc(SRC_LABEL[s] || s)}${extra}</span>`;
const FEATURE_LABEL = { ledger_photo: 'Leer libreta', map_columns: 'Columnas de Excel', draft_message: 'Redactar recordatorio', understand_reply: 'Entender respuesta', verify_receipt: 'Verificar comprobante' };
const TRACE_LABEL = {
  exif_removed: 'Foto sin EXIF', device_done: 'Nano listo', device_failed: 'Nano falló', device_missing: 'Sin Nano', total_mismatch: 'La suma no cuadra',
  low_confidence: 'Poca confianza', private_mode: 'Modo privado', offline: 'Sin internet', cloud_images_off: 'Fotos a la nube apagadas (Remote Config)',
  consent_no: 'El dueño dijo no', consent_yes: 'El dueño aceptó', cloud_done: 'Nube lista', complex_case: 'Caso complejo', simple_case: 'Caso sencillo',
  guard_ok: 'Revisión OK', guard_failed: 'Revisión falló → plantilla', long_message: 'Mensaje largo', rules_disagree: 'Reglas no coinciden',
  cloud_failed: 'Nube falló', deep_busy: 'Modelo grande ocupado → reintento', fields_missing: 'Faltan datos', editor_metadata: 'Huella de editor de fotos',
};
const traceHtml = (trace) => `<div class="trace">${(trace || []).map((t) => `<span class="step ${/device/.test(t.code) ? 'dev' : /cloud|consent_yes/.test(t.code) ? 'cld' : ''}">${esc(TRACE_LABEL[t.code] || t.code)}${t.ms ? ` · ${(t.ms / 1000).toFixed(1)} s` : ''}${t.redacted ? ` · ${t.redacted} datos ocultos` : ''}</span>`).join(icon('arrow'))}</div>`;

// ---------- Boot ----------

async function boot() {
  bindChrome();
  const rc = loadRemoteConfig();
  try {
    const uid = await ensureUser();
    store.start(uid);
  } catch (e) {
    $('#main').innerHTML = `<div class="empty">${icon('alert')}<h2>No pudimos abrir tu cuenta</h2><p>${esc(navigator.onLine ? 'Revisa tu conexión e intenta de nuevo.' : 'Sin internet: abre CobroFlow una vez con conexión.')}</p></div>`;
    return;
  }
  AI.onInspect((e) => { store.logAi(e); if (ui.view === 'inspector') render(); refreshEngine(); });
  store.subscribe(() => { if (store.state.ready) render(); });
  await rc;
  await refreshDevice();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

function bindChrome() {
  const go = (v) => { ui.view = v; render(); $('#main').focus({ preventScroll: true }); scrollTo(0, 0); };
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  $$('#mode-seg button').forEach((b) => b.addEventListener('click', () => {
    ui.mode = b.dataset.mode;
    try { localStorage.setItem('cobroflow-mode', ui.mode); } catch { /* not kept */ }
    paintMode();
    toast({ private: 'Modo privado: la IA solo corre en este equipo', smart: 'Modo híbrido: equipo primero, nube anonimizada cuando hace falta', cloud: 'Modo nube: Gemini en la nube (anonimizado; fotos con permiso)' }[ui.mode]);
    if (ui.view === 'inspector') render();
  }));
  paintMode();
  $('#settings-btn').addEventListener('click', openSettings);
  addEventListener('online', refreshNet);
  addEventListener('offline', refreshNet);
  refreshNet();
  document.addEventListener('click', (e) => {
    const go2 = e.target.closest('[data-go]');
    if (go2) { ui.view = go2.dataset.go; if (go2.dataset.filter) ui.filter = go2.dataset.filter; render(); scrollTo(0, 0); }
    const open = e.target.closest('[data-open]');
    if (open) openAccount(open.dataset.open, open.dataset.focus);
  });
}
function paintMode() { $$('#mode-seg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === ui.mode))); }
function refreshNet() {
  $('#net-pill').innerHTML = navigator.onLine ? '<span class="dot ok"></span>En línea' : '<span class="dot warn"></span>Sin internet · datos guardados';
}
async function refreshDevice() {
  ui.device = await AI.deviceStatus(false);
  ui.deviceImg = await AI.deviceStatus(true);
  refreshEngine();
}
const DEVICE_LABEL = {
  available: 'Gemini Nano listo', downloadable: 'Gemini Nano: falta descargar', downloading: 'Descargando Gemini Nano…',
  unavailable: 'Gemini Nano no disponible aquí', unsupported: 'Este navegador no trae Gemini Nano', off: 'IA en el equipo apagada (Remote Config)', unknown: 'Revisando…',
};
function refreshEngine() {
  const t = AI.inspector.totals;
  const ok = ui.device === 'available';
  $('#engine-card').innerHTML = `
    <div class="row"><span><span class="dot ${ok ? 'ok' : 'warn'}"></span> ${esc(DEVICE_LABEL[ui.device])}</span></div>
    <div class="row"><span class="muted">En el equipo</span><b class="num">${t.device}</b></div>
    <div class="row"><span class="muted">En la nube</span><b class="num">${t.cloud}</b></div>
    <div class="row"><span class="muted">Datos ocultos</span><b class="num">${t.redacted}</b></div>`;
}

// ---------- Render ----------

function render() {
  const s = store.state;
  $$('[data-view]').forEach((b) => (b.dataset.view === ui.view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  $('#biz-name').textContent = s.biz.name || 'Tu negocio';
  const list = todayList(s.accounts);
  $('#nav-today').textContent = list.length || '';
  const m = metrics(s.accounts, s.payments);
  $('#top-sub').textContent = s.accounts.length ? `${m.customers} clientes · ${money(m.outstanding)} por cobrar` : 'Sin cuentas todavía';
  const main = $('#main');
  if (!s.accounts.length && !['import', 'inspector'].includes(ui.view)) { main.innerHTML = viewWelcome(); bindWelcome(); return; }
  const views = { home: viewHome, today: viewToday, accounts: viewAccounts, import: viewImport, receipts: viewReceipts, inspector: viewInspector };
  main.innerHTML = (views[ui.view] || viewHome)(s, m, list);
  ({ accounts: bindAccounts, import: bindImport, receipts: bindReceipts, inspector: bindInspector })[ui.view]?.();
}

function viewWelcome() {
  return `<div class="card" style="max-width:720px;margin:24px auto;padding:28px">
    <span class="chip blue">${icon('spark')} IA híbrida · Firebase AI Logic</span>
    <h1 style="margin:14px 0 8px">Cobra lo que te deben, sin perseguir a nadie.</h1>
    <p class="muted" style="font-size:16px">Sube tu Excel o una foto de tu libreta. CobroFlow ordena quién te debe, te dice a quién escribir hoy, redacta el WhatsApp y entiende lo que el cliente responde. Gemini Nano trabaja en tu equipo; la nube solo entra cuando hace falta y sin nombres.</p>
    <div class="row wrap" style="margin-top:20px">
      <button class="btn cta" id="seed">${icon('spark')} Ver con datos de ejemplo</button>
      <button class="btn" data-go="import">${icon('upload')} Importar mis cuentas</button>
    </div>
    <p class="small muted" style="margin-top:14px">Los datos de ejemplo son inventados: un distribuidor de materiales en Santiago con 14 clientes.</p>
  </div>`;
}
function bindWelcome() {
  $('#seed')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Cargando…';
    await store.seedDemo();
    toast('Datos de ejemplo cargados');
  });
}

// ---------- Dashboard ----------

function viewHome(s, m, list) {
  const max = Math.max(1, ...m.weeks.map((w) => w.total));
  const agingTotal = Object.values(m.aging).reduce((a, b) => a + b, 0) || 1;
  const agingColors = ['#f5c518', '#f08c00', '#e8590c', '#ce1126'];
  const top = list.slice(0, 5);
  return `
  <div class="page-head"><div><h1>Buenos días${s.biz.owner ? `, ${esc(s.biz.owner.split(' ')[0])}` : ''}</h1><p>Esto es lo que tu negocio tiene por cobrar hoy, ${esc(fmtDate(todayIso(), true))}.</p></div>
    <button class="btn cta" data-go="today">${icon('target')} Cobrar hoy · ${list.length}</button></div>
  <section class="hero">
    <div class="money-card">
      <span class="label">Recuperado este mes</span>
      <span class="big">${money(m.recovered)}</span>
      <span class="delta">${Math.round(m.rate * 100)}% de la cartera cobrada este mes</span>
      <div class="bars" aria-label="Pagos confirmados por semana">${m.weeks.map((w, i) => `<div class="${i === 5 ? 'now' : ''}" style="height:${Math.max(6, Math.round((w.total / max) * 100))}%" title="${esc(fmtShort(w.start))}–${esc(fmtShort(w.end))}: ${esc(money(w.total))}"></div>`).join('')}</div>
      <div class="bars-legend"><span>hace 6 sem.</span><span>esta semana</span></div>
    </div>
    <div class="kpis">
      <div class="kpi"><span class="k">Por cobrar</span><span class="v">${moneyShort(m.outstanding)}</span></div>
      <button class="kpi red" data-go="accounts" data-filter="overdue"><span class="k">Vencido</span><span class="v">${moneyShort(m.overdue)}</span></button>
      <button class="kpi amber" data-go="accounts" data-filter="promised"><span class="k">Prometido</span><span class="v">${moneyShort(m.promised)}</span></button>
      <button class="kpi" data-go="today"><span class="k">Requieren atención hoy</span><span class="v">${m.attention}</span></button>
    </div>
  </section>
  <section class="grid g2">
    <div class="card">
      <div class="card-head"><h2>A quién cobrar hoy</h2><button class="btn ghost sm" data-go="today">Ver todo ${icon('arrow')}</button></div>
      <div class="acct-list">${top.map(acctRow).join('') || '<p class="muted">Nadie pendiente hoy.</p>'}</div>
    </div>
    <div class="grid">
      <div class="card">
        <div class="card-head"><h2>Antigüedad de lo vencido</h2><span class="money muted">${money(m.overdue)}</span></div>
        <div class="aging">${Object.values(m.aging).map((v, i) => `<span style="width:${(v / agingTotal) * 100}%;background:${agingColors[i]}"></span>`).join('')}</div>
        <div class="aging-legend">${Object.entries(m.aging).map(([k, v], i) => `<div><span class="sw" style="background:${agingColors[i]}"></span>${k} días<b>${moneyShort(v)}</b></div>`).join('')}</div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Promesas de esta semana</h2><span class="chip amber">${moneyShort(m.promised)}</span></div>
        ${m.promisesThisWeek.length ? `<div class="timeline">${m.promisesThisWeek.map((a) => `<div><b>${esc(fmtShort(a.promise.date))}</b><span><a href="#" data-open="${esc(a.id)}">${esc(a.customer)}</a> · <span class="money">${money(balance(a))}</span></span></div>`).join('')}</div>` : '<p class="muted">Ninguna promesa para los próximos 7 días.</p>'}
      </div>
      ${m.disputed ? `<div class="note warn">${icon('alert')}<span><b>${money(m.disputed)}</b> en facturas disputadas. CobroFlow pausa el cobro y te pide aclararlas primero.</span></div>` : ''}
    </div>
  </section>`;
}

function acctRow({ a, p }) {
  const lvl = p.score >= 60 ? 'p-high' : p.score >= 35 ? 'p-mid' : 'p-low';
  const st = statusOf(a);
  return `<button class="acct ${lvl}" data-open="${esc(a.id)}">
    <span class="score" aria-label="Prioridad ${p.score}">${p.score}</span>
    <span style="min-width:0"><span class="name">${esc(a.customer)}</span>
      <span class="why">${statusChip(st)}${p.reasons.slice(0, 2).filter((r) => r !== 'paid').map((r) => `<span class="chip">${esc(REASON_LABEL[r] || r)}</span>`).join('')}</span></span>
    <span class="right"><span class="bal">${money(balance(a))}</span><span class="small muted">${esc(ACTION_LABEL[p.action])}</span></span>
  </button>`;
}
function statusChip(st) {
  const cls = { paid: 'green', disputed: 'red', promised: 'amber', broken: 'red', partial: 'blue', overdue: 'red', due_soon: 'amber', current: '' }[st];
  return `<span class="chip ${cls}">${esc(STATUS_LABEL[st])}</span>`;
}

// ---------- Today ----------

function viewToday(s, m, list) {
  const now = new Date();
  const quiet = now.getHours() >= POLICY.quietStart || now.getHours() < POLICY.quietEnd;
  return `<div class="page-head"><div><h1>Cobrar hoy</h1><p>${list.length} clientes, ordenados por lo que más te conviene cobrar primero: monto, días de atraso, promesas incumplidas y respuestas.</p></div></div>
  ${quiet ? `<div class="note warn" style="margin-bottom:14px">${icon('alert')}<span>Son más de las ${POLICY.quietStart}:00. CobroFlow no abre WhatsApp en horario de descanso (${POLICY.quietStart}:00–${POLICY.quietEnd}:00). Puedes preparar los mensajes y enviarlos mañana.</span></div>` : ''}
  <div class="acct-list">${list.map(acctRow).join('') || '<div class="empty">' + icon('check') + '<h2>Todo al día</h2><p>No hay a quién cobrar hoy.</p></div>'}</div>
  <p class="small muted" style="margin-top:16px">Clientes con promesa vigente, contactados hace menos de ${POLICY.cooldownDays} días o al día no aparecen hoy. Quien pidió no recibir mensajes aparece como “Llamar”.</p>`;
}

// ---------- Accounts ----------

const FILTERS = { open: 'Abiertas', overdue: 'Vencidas', promised: 'Promesas', disputed: 'Disputas', partial: 'Parciales', paid: 'Pagadas', all: 'Todas' };
function viewAccounts(s) {
  const q = ui.q.toLowerCase();
  const rows = s.accounts.filter((a) => {
    const st = statusOf(a);
    const f = ui.filter;
    const okF = f === 'all' || (f === 'open' ? st !== 'paid' : f === 'overdue' ? ['overdue', 'broken'].includes(st) : st === f);
    return okF && (!q || a.customer.toLowerCase().includes(q) || String(a.invoice || '').toLowerCase().includes(q));
  }).sort((x, y) => balance(y) - balance(x));
  return `<div class="page-head"><div><h1>Cuentas por cobrar</h1><p>${s.accounts.length} facturas · ${money(s.accounts.reduce((t, a) => t + balance(a), 0))} pendiente</p></div>
    <button class="btn" id="add-acct">${icon('plus')} Agregar cuenta</button></div>
  <div class="filters">${Object.entries(FILTERS).map(([k, v]) => `<button data-filter="${k}" aria-pressed="${ui.filter === k}">${v}</button>`).join('')}
    <label class="search">${icon('search')}<input class="in" id="q" type="search" placeholder="Buscar cliente o factura" value="${esc(ui.q)}" aria-label="Buscar"></label></div>
  <div class="card table-wrap" style="padding:6px"><table class="t"><thead><tr><th>Cliente</th><th>Factura</th><th>Vence</th><th>Estado</th><th class="r">Saldo</th></tr></thead><tbody>
  ${rows.map((a) => `<tr><td><a href="#" data-open="${esc(a.id)}"><b>${esc(a.customer)}</b></a></td><td class="num">${esc(a.invoice || '—')}</td><td>${esc(fmtShort(a.due))}${daysOverdue(a) ? ` <span class="small muted">(${daysOverdue(a)} d)</span>` : ''}</td><td>${statusChip(statusOf(a))}</td><td class="r money">${money(balance(a))}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nada con este filtro.</td></tr>'}
  </tbody></table></div>`;
}
function bindAccounts() {
  $$('.filters [data-filter]').forEach((b) => b.addEventListener('click', () => { ui.filter = b.dataset.filter; render(); }));
  const q = $('#q');
  q?.addEventListener('input', () => { ui.q = q.value; const pos = q.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); });
  $('#add-acct')?.addEventListener('click', openAddAccount);
}
document.addEventListener('click', (e) => { if (e.target.closest('a[data-open]')) e.preventDefault(); });

function openAddAccount() {
  const dlg = $('#settings');
  $('#settings-body').innerHTML = `<form id="add-form" class="grid" style="gap:12px"><h2>Agregar cuenta</h2>
    <label class="f">Cliente<input class="in" name="customer" required maxlength="80" placeholder="Carlos Trading"></label>
    <div class="grid g2"><label class="f">Monto (RD$)<input class="in" name="amount" required inputmode="decimal" placeholder="45,000"></label>
    <label class="f">Vence<input class="in" name="due" type="date" value="${esc(addDays(todayIso(), 15))}"></label></div>
    <div class="grid g2"><label class="f">Factura<input class="in" name="invoice" maxlength="30" placeholder="F-1001"></label>
    <label class="f">WhatsApp<input class="in" name="phone" inputmode="tel" placeholder="809-555-0000"></label></div>
    <div class="row-end"><button type="button" class="btn ghost" value="cancel" id="add-cancel">Cancelar</button><button class="btn primary">Guardar</button></div></form>`;
  dlg.showModal();
  $('#add-cancel').onclick = () => dlg.close();
  $('#add-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const amount = parseMoney(f.get('amount'));
    if (!amount || amount <= 0) { toast('Escribe un monto válido'); return; }
    await store.addAccounts([{ customer: String(f.get('customer')).trim(), amount, due: f.get('due') || null, invoice: String(f.get('invoice') || '').trim() || null, phone: String(f.get('phone') || '').replace(/[^\d+]/g, '') || null }], 'manual');
    dlg.close();
    toast('Cuenta agregada');
  };
}

// ---------- Account sheet ----------

let sheetId = null;
function openAccount(id, focus) {
  sheetId = id;
  const dlg = $('#sheet');
  paintSheet(focus);
  if (!dlg.open) dlg.showModal();
  dlg.onclose = () => { sheetId = null; };
}
store.subscribe(() => { if (sheetId && $('#sheet').open && !paintSheet.busy) paintSheet(null, true); });

function paintSheet(focus, soft = false) {
  const a = store.state.accounts.find((x) => x.id === sheetId);
  if (!a) { $('#sheet').close(); return; }
  if (soft) { // only refresh the header facts and history, keep drafts and results
    $('#sheet-facts').innerHTML = factsHtml(a);
    $('#sheet-history').innerHTML = historyHtml(a);
    $('#sheet-status').innerHTML = statusChip(statusOf(a));
    return;
  }
  const biz = store.state.biz;
  const p = AI.isComplex(a);
  const can = canMessage(a);
  $('#sheet-body').innerHTML = `
  <div class="sheet-head">
    <div class="row" style="justify-content:space-between"><div class="row" style="min-width:0"><h2 id="sheet-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.customer)}</h2><span id="sheet-status">${statusChip(statusOf(a))}</span></div>
    <button class="icon-btn" id="sheet-close" aria-label="Cerrar">${icon('x')}</button></div>
    <div class="facts" id="sheet-facts">${factsHtml(a)}</div>
  </div>
  <div class="sheet-body">
    <section class="card">
      <div class="card-head"><h3>${icon('wa')} Recordatorio por WhatsApp</h3>${p ? '<span class="chip amber">Caso complejo</span>' : '<span class="chip green">Caso sencillo</span>'}</div>
      ${a.disputed ? `<div class="note warn" style="margin-bottom:10px">${icon('alert')}<span>Hay una disputa abierta. El mensaje propone revisar la factura, no cobra.</span></div>` : ''}
      ${a.optOut ? `<div class="note bad">${icon('phone')}<span>Este cliente pidió no recibir mensajes. CobroFlow no abre WhatsApp: llama${a.phone ? ` al <a href="tel:${esc(a.phone)}">${esc(a.phone)}</a>` : ''} o visita.</span></div>` : `
      <div class="row wrap" style="justify-content:space-between"><div class="tones" role="group" aria-label="Tono">${TONES.map((t) => `<button data-tone="${t}" aria-pressed="${t === (biz.tone || 'amable')}">${t}</button>`).join('')}</div>
      <button class="btn primary" id="draft">${icon('spark')} Redactar con IA</button></div>
      <div id="draft-out" style="margin-top:12px"></div>
      ${!can.ok && can.why !== 'opt_out' ? `<p class="small muted" style="margin-top:8px">${can.why === 'quiet_hours' ? `Horario de descanso: WhatsApp se habilita a las ${POLICY.quietEnd}:00.` : `Contactado hace poco: espera ${can.days} día(s) más antes de otro recordatorio.`}</p>` : ''}`}
    </section>
    <section class="card">
      <div class="card-head"><h3>${icon('chat')} ¿Qué respondió el cliente?</h3></div>
      <textarea class="in" id="reply-in" placeholder="Pega aquí la respuesta de WhatsApp. Ej: Estoy esperando que me paguen mañana. El viernes te transfiero."></textarea>
      <div class="row-end" style="margin-top:10px"><button class="btn primary" id="reply-go">${icon('spark')} Entender respuesta</button></div>
      <div id="reply-out"></div>
    </section>
    <section class="card">
      <div class="card-head"><h3>${icon('receipt')} Verificar comprobante de pago</h3></div>
      <label class="drop" id="sheet-drop">${icon('camera')}<span><b>Sube la captura de la transferencia</b><br><span class="small muted">Gemini Nano la lee en tu equipo y las reglas la comparan con esta factura.</span></span><input type="file" accept="image/*" id="sheet-file" hidden></label>
      <div id="sheet-receipt"></div>
    </section>
    <section class="card"><div class="card-head"><h3>Historial</h3><button class="btn ghost sm" id="pay-manual">Registrar pago manual</button></div><div id="sheet-history">${historyHtml(a)}</div>
      <div class="row-end">${a.disputed ? '<button class="btn sm" id="undispute">Disputa resuelta</button>' : ''}${a.optOut ? '<button class="btn sm" id="optin">El cliente aceptó mensajes otra vez</button>' : ''}<button class="btn ghost sm" id="del-acct">Eliminar cuenta</button></div></section>
  </div>`;
  $('#sheet-close').onclick = () => $('#sheet').close();
  let tone = biz.tone || 'amable';
  $$('[data-tone]').forEach((b) => b.addEventListener('click', () => { tone = b.dataset.tone; $$('[data-tone]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); }));
  $('#draft')?.addEventListener('click', () => doDraft(a, tone));
  $('#reply-go').addEventListener('click', () => doReply(a));
  $('#sheet-file').addEventListener('change', (e) => e.target.files[0] && doReceipt(e.target.files[0], a.id, '#sheet-receipt'));
  dropZone($('#sheet-drop'), (f) => doReceipt(f, a.id, '#sheet-receipt'));
  $('#pay-manual').addEventListener('click', () => manualPayment(a));
  $('#undispute')?.addEventListener('click', () => store.updateAccount(a.id, { disputed: false }, { kind: 'note', text: 'Disputa resuelta' }));
  $('#optin')?.addEventListener('click', () => store.updateAccount(a.id, { optOut: false }, { kind: 'note', text: 'El cliente volvió a aceptar mensajes' }));
  $('#del-acct').addEventListener('click', async () => { if (confirm(`¿Eliminar la cuenta de ${a.customer}? No se puede deshacer.`)) { await store.removeAccount(a.id); $('#sheet').close(); toast('Cuenta eliminada'); } });
  if (focus === 'reply') $('#reply-in').focus();
}

function factsHtml(a) {
  return `<div class="fact"><div class="k">Saldo</div><div class="v">${money(balance(a))}</div></div>
    <div class="fact"><div class="k">Factura</div><div class="v">${esc(a.invoice || '—')}</div></div>
    <div class="fact"><div class="k">Venció</div><div class="v">${esc(fmtShort(a.due))}${daysOverdue(a) ? ` · ${daysOverdue(a)}d` : ''}</div></div>
    <div class="fact"><div class="k">${a.promise?.date ? 'Promesa' : 'Abonado'}</div><div class="v">${a.promise?.date ? esc(fmtShort(a.promise.date)) : money(a.paid || 0)}</div></div>`;
}
const HIST = { import: 'Importada', message: 'Recordatorio enviado', reply: 'Respuesta', promise: 'Promesa registrada', payment: 'Pago confirmado', note: 'Nota' };
function historyHtml(a) {
  const h = [...(a.history || [])].reverse();
  if (!h.length) return '<p class="muted">Sin movimientos.</p>';
  return `<div class="timeline">${h.map((e) => `<div><b>${esc(fmtShort(e.at))}</b><span>${esc(HIST[e.kind] || e.kind)}${e.intent ? ` · ${esc(INTENT_LABEL[e.intent] || e.intent)}` : ''}${e.summary ? ` — ${esc(e.summary)}` : ''}${e.text ? ` — ${esc(e.text)}` : ''}${e.amount ? ` · <span class="money">${money(e.amount)}</span>` : ''}${e.source ? ` <span class="src ${esc(e.source)}" style="font-size:11px">${esc(SRC_LABEL[e.source] || e.source)}</span>` : ''}</span></div>`).join('')}</div>`;
}

const loading = (msg) => `<div class="loading"><div class="spinner"></div>${esc(msg)}</div>`;

async function doDraft(a, tone) {
  const out = $('#draft-out');
  const dev = ui.device === 'available';
  out.innerHTML = loading(ui.mode === 'private' || (dev && !AI.isComplex(a) && ui.mode !== 'cloud') ? 'Gemini Nano está escribiendo en tu equipo…' : 'Anonimizando y consultando a Gemini en la nube…');
  paintSheet.busy = true;
  try {
    const r = await AI.draftMessage(a, store.state.biz, tone, { mode: ui.mode });
    const can = canMessage(a);
    out.innerHTML = `<div class="row wrap" style="margin-bottom:8px">${srcChip(r.source)}${r.guard?.ok ? `<span class="chip green">${icon('check')} Monto exacto · sin amenazas · con opción de baja</span>` : ''}</div>
      ${traceHtml(r.trace)}
      <label class="f" style="margin-top:10px">Revisa y edita antes de enviar<textarea class="in" id="draft-text" rows="6">${esc(r.text)}</textarea></label>
      <div class="row-end">
        <button class="btn wa" id="send-wa" ${can.ok && a.phone ? '' : 'disabled'}>${icon('wa')} Aprobar y abrir WhatsApp</button>
      </div>
      ${!a.phone ? '<p class="small muted">Esta cuenta no tiene número de WhatsApp.</p>' : ''}`;
    $('#send-wa').addEventListener('click', async () => {
      const text = $('#draft-text').value.trim();
      window.open(waLink(a.phone, text), '_blank', 'noopener');
      await store.updateAccount(a.id, { lastContact: todayIso(), contacts: (a.contacts || 0) + 1 }, { kind: 'message', source: r.source, text: `${tone}` });
      toast('WhatsApp abierto. Contacto registrado.');
    });
  } catch (e) {
    out.innerHTML = `<div class="note bad">${icon('alert')}<span>No se pudo redactar: ${esc(e.message || e)}</span></div>`;
  } finally { paintSheet.busy = false; }
}

async function doReply(a) {
  const text = $('#reply-in').value.trim();
  const out = $('#reply-out');
  if (!text) { toast('Pega la respuesta del cliente'); return; }
  out.innerHTML = loading('Entendiendo la respuesta…');
  paintSheet.busy = true;
  try {
    const r = await AI.understandReply(text, a, store.state.biz, { mode: ui.mode });
    const apply = {
      promise_to_pay: r.date ? `Registrar promesa para el ${fmtDate(r.date)}` : 'Registrar promesa',
      partial_payment: r.date ? `Registrar abono prometido para el ${fmtDate(r.date)}` : 'Registrar plan de abonos',
      claims_paid: 'Anotar y pedir comprobante', dispute: 'Marcar en disputa (pausa el cobro)', opt_out: 'No enviar más mensajes',
      hardship: 'Anotar y ofrecer plan', ask_info: 'Anotar', refuse: 'Anotar y escalar', other: 'Anotar',
    }[r.intent];
    out.innerHTML = `<div class="result" style="margin-top:12px">
      <div class="row wrap">${srcChip(r.source)}<span class="chip ${r.agree ? 'green' : 'amber'}">${r.agree ? 'IA y reglas coinciden' : 'IA y reglas no coinciden: revisa'}</span></div>
      ${traceHtml(r.trace)}
      <dl class="kv"><dt>Intención</dt><dd><b>${esc(INTENT_LABEL[r.intent])}</b>${r.intents.length > 1 ? ` <span class="small muted">(también: ${r.intents.slice(1).map((i) => esc(INTENT_LABEL[i])).join(', ')})</span>` : ''}</dd>
      ${r.date ? `<dt>Fecha de pago</dt><dd><b>${esc(fmtDate(r.date, true))}</b> <span class="small muted">— calculada por reglas de “${esc(r.datePhrase)}”</span></dd>` : ''}
      <dt>Monto</dt><dd class="money">${r.amount ? money(r.amount) : `${money(balance(a))} (saldo completo)`}</dd>
      ${r.summary ? `<dt>Resumen</dt><dd>${esc(r.summary)}</dd>` : ''}
      <dt>Siguiente paso</dt><dd>${esc(r.next.label)}${r.next.date ? ` · <b>${esc(fmtShort(r.next.date))}</b>` : ''}</dd></dl>
      <div class="row-end"><button class="btn primary" id="apply-reply">${icon('check')} ${esc(apply)}</button></div></div>`;
    $('#apply-reply').addEventListener('click', async () => {
      const patch = {};
      if (['promise_to_pay', 'partial_payment'].includes(r.intent) && r.date) patch.promise = { date: r.date, phrase: r.datePhrase, at: todayIso(), amount: r.amount || null };
      if (statusOf(a) === 'broken' && patch.promise) patch.promisesBroken = (a.promisesBroken || 0) + 1;
      if (r.intent === 'dispute') patch.disputed = true;
      if (r.intent === 'opt_out') patch.optOut = true;
      await store.updateAccount(a.id, patch, { kind: 'reply', intent: r.intent, summary: r.summary || INTENT_LABEL[r.intent], source: r.source });
      toast('Respuesta registrada');
      out.innerHTML = '';
      $('#reply-in').value = '';
      if (r.intent === 'claims_paid') $('#sheet-drop').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  } catch (e) {
    out.innerHTML = `<div class="note bad">${icon('alert')}<span>No se pudo analizar: ${esc(e.message || e)}</span></div>`;
  } finally { paintSheet.busy = false; }
}

function askConsent(reason, kind) {
  const dlg = $('#consent');
  const what = kind === 'ledger' ? 'la foto de tu libreta' : 'la imagen del comprobante';
  $('#consent-text').textContent = {
    second_read: `Gemini Nano ya leyó ${what} en tu equipo, pero no quedó seguro. ¿Quieres una segunda lectura con Gemini en la nube?`,
    no_device: `Este equipo no tiene Gemini Nano listo. Para leer ${what} hace falta Gemini en la nube.`,
    cloud_mode: `Estás en modo nube. ${what[0].toUpperCase()}${what.slice(1)} se leerá con Gemini en la nube.`,
  }[reason] || '¿Enviar a la nube?';
  $('#consent-list').innerHTML = `<li>Se envía solo esta imagen, re-codificada: sin ubicación GPS ni datos del teléfono.</li><li>Va protegida por Firebase App Check.</li><li>El Inspector híbrido registra el envío y su tamaño.</li>`;
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((res) => { dlg.onclose = () => res(dlg.returnValue === 'yes'); });
}

async function doReceipt(file, accountId, target) {
  const out = $(target);
  out.innerHTML = loading('Preparando la imagen en tu equipo…');
  paintSheet.busy = true;
  try {
    const photo = await preparePhoto(file);
    out.innerHTML = `<img class="preview-img" src="${photo.url}" alt="Comprobante subido" style="margin-top:12px">${loading(ui.deviceImg === 'available' && ui.mode !== 'cloud' ? 'Gemini Nano está leyendo el comprobante en tu equipo…' : 'Leyendo el comprobante…')}`;
    const s = store.state;
    const r = await AI.readReceipt(photo, { accounts: s.accounts, payments: s.payments, business: s.biz, accountId }, { mode: ui.mode, askConsent });
    out.innerHTML = `<img class="preview-img" src="${photo.url}" alt="Comprobante subido" style="margin-top:12px">${receiptHtml(r)}`;
    bindReceiptResult(r, out);
  } catch (e) {
    out.innerHTML = `<div class="note bad" style="margin-top:12px">${icon('alert')}<span>No se pudo leer la imagen: ${esc(e.message || e)}</span></div>`;
  } finally { paintSheet.busy = false; }
}

function receiptHtml(r) {
  if (!r.check) return `<div class="note warn" style="margin-top:12px">${icon('alert')}<span>No se pudo leer el comprobante${r.trace?.some((t) => t.code === 'consent_no') ? ' sin la nube' : ''}. Revísalo a mano contra tu banco.</span></div>${traceHtml(r.trace)}`;
  const c = r.check;
  const d = r.read || {};
  const vIcon = { match: 'check', review: 'alert', suspicious: 'alert' }[c.verdict];
  return `<div class="result" style="margin-top:12px">
    <div class="verdict ${c.verdict}">${icon(vIcon)}<span>${esc(VERDICT_LABEL[c.verdict])}${c.account ? ` · ${esc(c.account.customer)}` : ''}</span></div>
    <div class="row wrap">${srcChip(r.source)}</div>
    ${traceHtml(r.trace)}
    <dl class="kv"><dt>Monto</dt><dd class="money">${c.amount ? money(c.amount) : '—'}${c.kind === 'exact' ? ' <span class="chip green">igual al saldo</span>' : c.kind === 'partial' ? ` <span class="chip blue">abono de ${money(balance(c.account))}</span>` : ''}</dd>
    <dt>Fecha</dt><dd>${esc(c.date ? fmtDate(c.date, true) : d.date || '—')}</dd>
    <dt>Referencia</dt><dd class="num">${esc(c.reference || '—')}</dd>
    <dt>Banco</dt><dd>${esc(d.bank || '—')}</dd>
    <dt>Beneficiario</dt><dd>${esc(d.beneficiary || '—')}</dd>
    <dt>Remitente</dt><dd>${esc(d.sender || '—')}</dd></dl>
    <ul class="flags">${c.flags.length ? c.flags.map((f) => `<li><span class="lv ${f.level}"></span>${esc(FLAG_LABEL[f.code] || f.code)}</li>`).join('') : `<li><span class="lv ok"></span>Monto, fecha, referencia y beneficiario coinciden</li>`}</ul>
    <div class="note">${icon('shield')}<span>CobroFlow nunca marca un pago como recibido solo por una captura. Confirma en tu banco y luego registra.</span></div>
    ${c.account && c.amount ? `<div class="row-end"><button class="btn ${c.verdict === 'match' ? 'primary' : ''}" id="confirm-pay">${icon('check')} Ya lo vi en mi banco: registrar ${money(Math.min(c.amount, balance(c.account)))}</button></div>` : ''}
  </div>`;
}
function bindReceiptResult(r, out) {
  $('#confirm-pay', out)?.addEventListener('click', async (e) => {
    const c = r.check;
    if (c.verdict === 'suspicious' && !confirm('Este comprobante tiene señales de alerta. ¿Confirmaste el dinero en tu banco?')) return;
    e.target.disabled = true;
    const amount = Math.min(c.amount, balance(c.account));
    await store.addPayment({ accountId: c.account.id, amount, date: c.date || todayIso(), reference: c.reference || null, bank: r.read?.bank || null, verdict: c.verdict, flags: c.flags.map((f) => f.code), confirmed: true, source: r.source });
    await store.updateAccount(c.account.id, { paid: (Number(c.account.paid) || 0) + amount, promise: null }, { kind: 'payment', amount, source: r.source });
    toast(`Pago de ${money(amount)} registrado`);
    e.target.textContent = 'Registrado';
  });
}

async function manualPayment(a) {
  const v = prompt(`Monto recibido de ${a.customer} (saldo ${money(balance(a))}):`, String(balance(a)));
  const amount = parseMoney(v);
  if (!amount || amount <= 0) return;
  const amt = Math.min(amount, balance(a));
  await store.addPayment({ accountId: a.id, amount: amt, date: todayIso(), verdict: 'match', flags: [], confirmed: true, source: 'manual' });
  await store.updateAccount(a.id, { paid: (Number(a.paid) || 0) + amt, promise: null }, { kind: 'payment', amount: amt });
  toast('Pago registrado');
}

function dropZone(el, onFile) {
  if (!el) return;
  ['dragenter', 'dragover'].forEach((ev) => el.addEventListener(ev, (e) => { e.preventDefault(); el.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => el.addEventListener(ev, (e) => { e.preventDefault(); el.classList.remove('over'); }));
  el.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) onFile(f); });
}
async function sampleFile(path, name, type) {
  const r = await fetch(path);
  return new File([await r.blob()], name, { type });
}

// ---------- Import ----------

function viewImport() {
  return `<div class="page-head"><div><h1>Importar cuentas</h1><p>No cambies tu sistema: trae lo que ya tienes. Todo se lee en tu equipo.</p></div></div>
  <section class="grid g2">
    <div class="card"><div class="card-head"><h2>${icon('sheet')} Excel o CSV</h2><span class="src rules">Reglas locales</span></div>
      <label class="drop" id="drop-sheet">${icon('upload')}<span><b>Sube tu archivo .xlsx o .csv</b><br><span class="small muted">Exportado de tu sistema contable o de Excel. Se lee aquí, sin subirlo a ningún servidor.</span></span><input type="file" id="file-sheet" accept=".xlsx,.csv,.tsv,.txt" hidden></label>
      <div class="samples" style="margin-top:10px"><button class="btn sm" id="sample-xlsx">Probar con Excel de ejemplo</button></div></div>
    <div class="card"><div class="card-head"><h2>${icon('camera')} Foto de la libreta</h2><span class="src on_device">Gemini Nano</span></div>
      <label class="drop" id="drop-photo">${icon('camera')}<span><b>Toma o sube una foto de tu libreta de fiados</b><br><span class="small muted">Gemini Nano la lee en tu equipo; la suma se revisa con reglas.</span></span><input type="file" id="file-photo" accept="image/*" capture="environment" hidden></label>
      <div class="samples" style="margin-top:10px"><button class="thumb" id="sample-ledger"><img src="samples/libreta.jpg" alt="Libreta de ejemplo">Libreta de ejemplo</button></div></div>
  </section>
  <div id="import-out" style="margin-top:16px"></div>`;
}
function bindImport() {
  $('#file-sheet').addEventListener('change', (e) => e.target.files[0] && importSheet(e.target.files[0]));
  $('#file-photo').addEventListener('change', (e) => e.target.files[0] && importPhoto(e.target.files[0]));
  dropZone($('#drop-sheet'), importSheet);
  dropZone($('#drop-photo'), importPhoto);
  $('#sample-xlsx').addEventListener('click', async () => importSheet(await sampleFile('samples/cuentas-por-cobrar.xlsx', 'cuentas-por-cobrar.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')));
  $('#sample-ledger').addEventListener('click', async () => importPhoto(await sampleFile('samples/libreta.jpg', 'libreta.jpg', 'image/jpeg')));
}

async function importSheet(file) {
  const out = $('#import-out');
  out.innerHTML = loading('Leyendo la hoja en tu equipo…');
  try {
    let rows;
    if (/\.xlsx$/i.test(file.name)) rows = await readXlsx(await file.arrayBuffer());
    else rows = parseCsv(await file.text());
    if (rows.length < 2) throw new Error('La hoja está vacía');
    const headerIdx = rows.findIndex((r) => r.filter((c) => String(c).trim()).length >= 2);
    const headers = rows[headerIdx].map(String);
    let map = guessColumns(headers);
    let via = 'rules';
    if (map.customer == null || (map.amount == null && map.balance == null)) {
      out.innerHTML = loading('Las columnas no son claras: la IA las está identificando (solo los encabezados)…');
      const m = await AI.mapColumns(headers, { mode: ui.mode }).catch(() => null);
      if (m) { map = { ...m, ...map }; via = 'ai'; }
    }
    const { accounts, skipped } = rowsToAccounts(rows.slice(headerIdx + 1), map);
    showImportPreview(accounts, { kind: 'sheet', name: file.name, skipped, via, map, headers });
  } catch (e) {
    out.innerHTML = `<div class="note bad">${icon('alert')}<span>No se pudo leer el archivo: ${esc(e.message || e)}</span></div>`;
  }
}

async function importPhoto(file) {
  const out = $('#import-out');
  out.innerHTML = loading('Preparando la foto (sin EXIF)…');
  try {
    const photo = await preparePhoto(file);
    out.innerHTML = `<div class="card"><img class="preview-img" src="${photo.url}" alt="Libreta subida">${loading(ui.deviceImg === 'available' && ui.mode !== 'cloud' ? 'Gemini Nano está leyendo la libreta en tu equipo (la primera vez puede tardar un minuto)…' : 'Leyendo la libreta…')}</div>`;
    const r = await AI.readLedgerPhoto(photo, { mode: ui.mode, askConsent });
    const accounts = (r.rows || []).map((x) => ({
      customer: x.customer, amount: x.amount,
      // "abonó 2,000" written next to the line is a partial payment already received.
      paid: /abon|pag[oó]/i.test(x.note || '') ? Math.min(findAmounts(x.note)[0] || 0, x.amount) : 0, due: parseCellDate(x.due) || null, invoice: x.invoice || null,
      phone: String(x.phone || '').replace(/[^\d+]/g, '') || null, notes: x.note || null,
    }));
    showImportPreview(accounts, { kind: 'photo', photo, source: r.source, check: r.check, trace: r.trace });
  } catch (e) {
    out.innerHTML = `<div class="note bad">${icon('alert')}<span>No se pudo leer la foto: ${esc(e.message || e)}</span></div>`;
  }
}

function showImportPreview(accounts, info) {
  ui.importPreview = accounts;
  const out = $('#import-out');
  const sum = accounts.reduce((s, a) => s + (a.amount - (a.paid || 0)), 0);
  const ch = info.check;
  out.innerHTML = `<div class="card">
    ${info.photo ? `<img class="preview-img" src="${info.photo.url}" alt="Libreta subida" style="margin-bottom:12px">` : ''}
    <div class="card-head"><h2>${accounts.length} cuentas encontradas · <span class="money">${money(sum)}</span></h2>
      ${info.kind === 'photo' ? srcChip(info.source || 'failed') : `<span class="src ${info.via === 'ai' ? 'on_device' : 'rules'}">${info.via === 'ai' ? 'Columnas: IA + reglas' : 'Columnas: reglas locales'}</span>`}</div>
    ${info.trace ? traceHtml(info.trace) : ''}
    ${ch ? (ch.totalOk === true ? `<div class="note good" style="margin:10px 0">${icon('check')}<span>La suma (${money(ch.sum)}) cuadra con el total escrito en la libreta.</span></div>`
      : ch.totalOk === false ? `<div class="note warn" style="margin:10px 0">${icon('alert')}<span>La suma (${money(ch.sum)}) no cuadra con el total escrito. Revisa las cifras antes de importar.</span></div>` : '') : ''}
    ${ch?.problems?.some((p) => p.code === 'total_row_removed') ? '<p class="small muted">Se quitó la línea de TOTAL para no contarla como cliente.</p>' : ''}
    ${info.skipped?.length ? `<p class="small muted">${info.skipped.length} filas omitidas (totales o sin monto).</p>` : ''}
    <div class="table-wrap"><table class="t" id="prev"><thead><tr><th>Cliente</th><th>Factura</th><th>Vence</th><th class="r">Monto</th><th class="r">Abonado</th></tr></thead><tbody>
    ${accounts.map((a, i) => `<tr><td><input class="in" data-i="${i}" data-k="customer" value="${esc(a.customer)}" aria-label="Cliente"></td><td class="num">${esc(a.invoice || '—')}</td><td>${esc(fmtShort(a.due))}</td><td class="r"><input class="in num" style="text-align:right;max-width:130px" data-i="${i}" data-k="amount" value="${esc(a.amount)}" aria-label="Monto"></td><td class="r money">${money(a.paid || 0)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="row-end"><button class="btn ghost" id="imp-cancel">Descartar</button><button class="btn cta" id="imp-go" ${accounts.length ? '' : 'disabled'}>${icon('check')} Importar ${accounts.length} cuentas</button></div></div>`;
  $$('#prev input').forEach((inp) => inp.addEventListener('change', () => {
    const a = ui.importPreview[Number(inp.dataset.i)];
    if (inp.dataset.k === 'amount') { const n = parseMoney(inp.value); if (n > 0) a.amount = n; else inp.value = a.amount; } else a.customer = inp.value.trim().slice(0, 80);
  }));
  $('#imp-cancel').onclick = () => { out.innerHTML = ''; };
  $('#imp-go').onclick = async (e) => {
    e.target.disabled = true;
    await store.addAccounts(ui.importPreview.filter((a) => a.customer && a.amount > 0), info.kind === 'photo' ? `photo:${info.source || 'none'}` : 'sheet');
    toast(`${ui.importPreview.length} cuentas importadas`);
    ui.view = 'today';
    render();
  };
}

// ---------- Receipts ----------

function viewReceipts(s) {
  const pays = [...s.payments].sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const name = (id) => s.accounts.find((a) => a.id === id)?.customer || '';
  return `<div class="page-head"><div><h1>Verificar comprobantes</h1><p>Un cliente dice “ya te transferí”. Sube la captura: CobroFlow revisa monto, fecha, referencia, beneficiario y si la referencia ya se usó.</p></div></div>
  <section class="grid g2">
    <div class="card">
      <label class="drop" id="drop-rcpt">${icon('receipt')}<span><b>Sube la captura del comprobante</b><br><span class="small muted">Se busca sola la factura que coincide.</span></span><input type="file" id="file-rcpt" accept="image/*" hidden></label>
      <p class="small muted" style="margin:12px 0 6px">Prueba con comprobantes de ejemplo (inventados):</p>
      <div class="samples">${Object.entries(SAMPLE_LABEL).map(([k, v]) => `<button class="thumb" data-sample="${k}"><img src="${thumbs[k] || (thumbs[k] = receiptThumb(k))}" alt="">${esc(v)}</button>`).join('')}</div>
      <div id="rcpt-out"></div>
    </div>
    <div class="card"><div class="card-head"><h2>Pagos confirmados</h2><span class="money">${money(pays.filter((p) => p.confirmed).reduce((t, p) => t + p.amount, 0))}</span></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Fecha</th><th>Cliente</th><th>Ref.</th><th class="r">Monto</th></tr></thead><tbody>
      ${pays.map((p) => `<tr><td>${esc(fmtShort(p.date))}</td><td>${esc(name(p.accountId) || p.bank || '—')}</td><td class="num small">${esc(p.reference || '—')}</td><td class="r money">${money(p.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aún no hay pagos.</td></tr>'}
      </tbody></table></div></div>
  </section>`;
}
function bindReceipts() {
  $('#file-rcpt').addEventListener('change', (e) => e.target.files[0] && doReceipt(e.target.files[0], null, '#rcpt-out'));
  dropZone($('#drop-rcpt'), (f) => doReceipt(f, null, '#rcpt-out'));
  $$('[data-sample]').forEach((b) => b.addEventListener('click', async () => doReceipt(await receiptFile(b.dataset.sample), null, '#rcpt-out')));
}

// ---------- Hybrid Inspector ----------

function viewInspector() {
  const t = AI.inspector.totals;
  const e = AI.inspector.entries;
  const last = e.find((x) => x.steps?.length);
  const node = (s, src) => {
    const cls = /Nano/.test(s) ? 'dev' : /nube|Gemini/.test(s) ? 'cld' : '';
    return `<span class="node ${cls}">${esc(s)}</span>`;
  };
  return `<div class="page-head"><div><h1>Inspector híbrido</h1><p>Cada vez que CobroFlow usa IA, aquí ves dónde corrió, con qué modelo, cuánto tardó, qué salió de tu equipo y por qué.</p></div></div>
  <section class="grid g4" style="margin-bottom:16px">
    <div class="kpi green"><span class="k"><span class="dot ok"></span>En tu equipo</span><span class="v">${t.device}</span></div>
    <div class="kpi"><span class="k"><span class="dot cloud"></span>En la nube</span><span class="v">${t.cloud}</span></div>
    <div class="kpi"><span class="k">Bytes enviados</span><span class="v">${t.bytesOut.toLocaleString('es-DO')}</span></div>
    <div class="kpi amber"><span class="k">Datos personales ocultados</span><span class="v">${t.redacted}</span></div>
  </section>
  <section class="grid g2" style="margin-bottom:16px">
    <div class="card"><h2 style="margin-bottom:10px">Motor de IA</h2>
      <dl class="kv"><dt>Gemini Nano</dt><dd><span class="dot ${ui.device === 'available' ? 'ok' : 'warn'}"></span> ${esc(DEVICE_LABEL[ui.device])}${ui.deviceImg !== ui.device ? ` · imágenes: ${esc(DEVICE_LABEL[ui.deviceImg])}` : ''}</dd>
      <dt>Nube</dt><dd class="num">${esc(settings.cloudModel)} · casos complejos: ${esc(settings.deepModel)}</dd>
      <dt>Modo</dt><dd>${{ private: 'Privado: solo en el equipo', smart: 'Híbrido: equipo primero, nube anonimizada si hace falta', cloud: 'Nube: todo en Gemini nube (anonimizado)' }[ui.mode]}</dd>
      <dt>Remote Config</dt><dd>${settings.source === 'remote' ? 'Valores del servidor' : 'Valores por defecto'} · horario ${POLICY.quietEnd}:00–${POLICY.quietStart}:00 · espera ${POLICY.cooldownDays} días</dd>
      <dt>Seguridad</dt><dd>App Check (reCAPTCHA Enterprise) en cada llamada · reglas de Firestore por dueño</dd></dl>
      ${['downloadable', 'downloading'].includes(ui.device) ? `<div class="row-end"><button class="btn primary" id="dl-nano">${icon('chip')} Descargar Gemini Nano</button></div>` : ''}
      ${ui.device === 'unsupported' ? '<p class="small muted" style="margin-top:8px">Gemini Nano corre en Chrome de escritorio 139+ con la Prompt API activa. En otros navegadores CobroFlow usa la nube con datos anonimizados.</p>' : ''}
    </div>
    <div class="card"><h2 style="margin-bottom:10px">Cómo decide</h2>
      <div class="timeline" style="font-size:14px">
        <div><b>Fotos</b><span>Libreta y comprobantes: <span class="src on_device">Nano</span> primero. La nube solo como segunda lectura y <b>con tu permiso</b>.</span></div>
        <div><b>Respuestas</b><span><span class="src on_device">Nano</span> + reglas. Si dudan o no coinciden: <span class="src in_cloud">nube</span> con nombres, teléfonos y cédulas ocultos.</span></div>
        <div><b>Mensajes</b><span>Casos sencillos: <span class="src on_device">Nano</span> con datos reales. Disputas y promesas rotas: <span class="src in_cloud">nube</span> anonimizada; los nombres vuelven en tu equipo.</span></div>
        <div><b>Números</b><span>Fechas, montos, prioridad y veredictos: <span class="src rules">reglas locales</span>. La IA nunca los inventa.</span></div>
      </div></div>
  </section>
  ${last ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Último recorrido · ${esc(FEATURE_LABEL[last.feature] || last.feature)}</h2>${srcChip(last.source)}</div>
    <div class="flow">${last.steps.map((s) => node(s)).join(`<span class="arrow">${icon('arrow')}</span>`)}</div>
    <p class="small muted" style="margin-top:8px">${esc(last.reason || '')}</p></div>` : ''}
  <div class="card"><div class="card-head"><h2>Registro</h2><span class="small muted">${e.length} llamadas en esta sesión</span></div>
  <div class="log">${e.map(logItem).join('') || `<div class="empty">${icon('chip')}<p>Todavía no hay llamadas. Abre una cuenta en “Cobrar hoy” y redacta un recordatorio, o verifica un comprobante.</p></div>`}</div></div>`;
}
function logItem(x) {
  const prev = x.preview ? esc(x.preview).replace(/\[(CLIENTE|NEGOCIO|DUENO|TEL|CEDULA|CUENTA|EMAIL|CONTACTO)(_\d+)?\]/g, '<span class="ph">$&</span>') : '';
  return `<div class="log-item"><div class="top-row">${srcChip(x.source)}<span class="feat">${esc(FEATURE_LABEL[x.feature] || x.feature)}</span>
    <span class="meta"><span>${esc(x.model)}</span><span>${x.ms ? (x.ms / 1000).toFixed(1) + ' s' : '—'}</span><span>${x.bytesOut ? x.bytesOut.toLocaleString('es-DO') + ' B enviados' : '0 B enviados'}</span></span></div>
    <div class="small">${esc(x.reason || '')}${x.error ? ` · <span style="color:var(--red-text)">${esc(x.error)}</span>` : ''}</div>
    <div class="row wrap small">${x.source === 'in_cloud' ? (x.personalSent ? '<span class="chip amber">Imagen enviada con permiso</span>' : `<span class="chip green">${icon('shield')} Sin datos personales · ${x.redacted} ocultos</span>`) : x.source === 'on_device' ? `<span class="chip green">${icon('lock')} Nada salió del equipo</span>` : ''}<span class="muted num">${esc(x.mode)}</span></div>
    ${x.steps?.length ? `<div class="flow">${x.steps.map((s) => `<span class="node ${/Nano/.test(s) ? 'dev' : /nube/.test(s) ? 'cld' : ''}">${esc(s)}</span>`).join(`<span class="arrow">${icon('arrow')}</span>`)}</div>` : ''}
    ${prev ? `<details><summary>Ver exactamente lo que se envió a la nube</summary><pre>${prev}</pre></details>` : ''}</div>`;
}
function bindInspector() {
  $('#dl-nano')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'Descargando…';
    await AI.prepareDevice((p) => { e.target.textContent = `Descargando… ${Math.round((p?.loaded || 0) * 100)}%`; });
    await refreshDevice();
    render();
  });
}

// ---------- Settings ----------

function openSettings() {
  const b = store.state.biz;
  const dlg = $('#settings');
  $('#settings-body').innerHTML = `<form id="biz-form" class="grid" style="gap:12px"><h2 id="settings-title">Tu negocio</h2>
    <label class="f">Nombre del negocio<input class="in" name="name" maxlength="80" value="${esc(b.name || '')}" placeholder="Materiales Cibao SRL"></label>
    <label class="f">Tu nombre<input class="in" name="owner" maxlength="60" value="${esc(b.owner || '')}"></label>
    <label class="f">Datos para pagar (se agregan al mensaje)<input class="in" name="bank" maxlength="160" value="${esc(b.bank || '')}" placeholder="Banreservas cta. 000-000000-0 a nombre de…"></label>
    <label class="f">Tono por defecto<select class="in" name="tone">${TONES.map((t) => `<option ${t === (b.tone || 'amable') ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <div class="divider"></div>
    <div class="row wrap"><button type="button" class="btn sm" id="reset-demo">Reiniciar datos de ejemplo</button><button type="button" class="btn ghost sm" id="wipe">Borrar todas mis cuentas</button></div>
    <div class="row-end"><button type="button" class="btn ghost" id="set-cancel">Cerrar</button><button class="btn primary">Guardar</button></div></form>`;
  dlg.showModal();
  $('#set-cancel').onclick = () => dlg.close();
  $('#biz-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await store.saveBiz({ name: String(f.get('name')).trim(), owner: String(f.get('owner')).trim(), bank: String(f.get('bank')).trim(), tone: f.get('tone') });
    dlg.close();
    toast('Guardado');
  };
  $('#reset-demo').onclick = async () => { if (!confirm('Se borran tus cuentas y pagos y se cargan los de ejemplo. ¿Seguir?')) return; await store.wipe(); await store.seedDemo(); dlg.close(); toast('Datos de ejemplo reiniciados'); };
  $('#wipe').onclick = async () => { if (!confirm('¿Borrar todas las cuentas y pagos? No se puede deshacer.')) return; await store.wipe(); dlg.close(); toast('Cuentas borradas'); };
}

boot();
