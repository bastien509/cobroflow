// CobroFlow local rules: everything that must be exact runs here, in plain code, on the device.
// The AI reads and writes language; these rules decide numbers, dates, priorities and verdicts.
// No network, no model: the same input always gives the same answer, and node tests cover it.

// ---------- Dates (local calendar days as 'YYYY-MM-DD') ----------

const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromIso = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
export const todayIso = () => iso(new Date());
export function addDays(s, n) {
  const d = fromIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
}
export function daysBetween(a, b) {
  const x = fromIso(a);
  const y = fromIso(b);
  if (!x || !y) return 0;
  return Math.round((y - x) / 86400000);
}

export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_KEYS = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11,
  jan: 0, apr: 3, aug: 7, dec: 11 };
export const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const WEEKDAY_RE = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, 'miércoles': 3, jueves: 4, viernes: 5, sabado: 6, 'sábado': 6 };

export function fmtDate(s, withYear = false) {
  const d = fromIso(s);
  if (!d) return '—';
  return `${d.getDate()} de ${MONTHS[d.getMonth()]}${withYear ? ` de ${d.getFullYear()}` : ''}`;
}
export function fmtShort(s) {
  const d = fromIso(s);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}` : '—';
}

const strip = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Reads a date out of a table cell: 2026-11-15, 15/11/2026, 15-11-26, 15 nov 2026, 15-nov, Excel serial 46341.
 * Day-first, as in the Dominican Republic.
 */
export function parseCellDate(v, today = todayIso()) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  // Drop a trailing time: "29/11/2026 10:41 a. m.", "2026-11-29T10:41", "29 nov 2026, 10:41".
  const s = strip(v).trim().replace(/[t,\s]+\d{1,2}:\d{2}.*$/, '').trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(s);
  if (m) return valid(m[3] ? fullYear(+m[3]) : +today.slice(0, 4), +m[2], +m[1]);
  m = /^(\d{1,2})\s*(?:de\s+|-|\/|\s)?([a-z]{3})[a-z]*\.?(?:\s*(?:de\s+|-|\/|\s)?(\d{2,4}))?$/.exec(s);
  if (m && m[2] in MONTH_KEYS) return valid(m[3] ? fullYear(+m[3]) : +today.slice(0, 4), MONTH_KEYS[m[2]] + 1, +m[1]);
  if (/^\d{5}$/.test(s)) return parseCellDate(Number(s), today);
  return null;
}
const fullYear = (y) => (y < 100 ? 2000 + y : y);
function valid(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const dt = new Date(y, mo - 1, d);
  return dt.getMonth() === mo - 1 ? iso(dt) : null;
}

/**
 * Finds the payment date a customer promised in a Spanish message, relative to today.
 * "El viernes te transfiero" → next Friday. Returns { date, phrase } or null.
 * The model only points at the words; this code computes the calendar date, so it is never invented.
 */
export function parsePromiseDate(text, today = todayIso()) {
  const s = strip(text);
  const t = fromIso(today);
  const out = (d, phrase) => ({ date: iso(d), phrase });
  if (/\bpasado\s+manana\b/.test(s)) { const d = new Date(t); d.setDate(d.getDate() + 2); return out(d, 'pasado mañana'); }
  if (/\bmanana\b/.test(s) && !/\bmanana\s+(?:me|nos)\s+pagan\b.*\b(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.test(s)) {
    // "mañana me pagan, el viernes te transfiero": the promise is the weekday, not mañana.
    const wd = /\b(?:el|este|para el|proximo|el proximo)\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/.exec(s);
    if (!wd) { const d = new Date(t); d.setDate(d.getDate() + 1); return out(d, 'mañana'); }
  }
  let m = /\ben\s+(\d{1,2}|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|diez|quince)\s+(dias?|semanas?)\b/.exec(s);
  if (m) {
    const n = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, diez: 10, quince: 15 }[m[1]] ?? Number(m[1]);
    const d = new Date(t); d.setDate(d.getDate() + n * (m[2].startsWith('semana') ? 7 : 1));
    return out(d, m[0].trim());
  }
  m = /\b(\d{1,2})\s+de\s+([a-z]+)\b/.exec(s);
  if (m && m[2].slice(0, 3) in MONTH_KEYS) {
    let y = t.getFullYear();
    let d = new Date(y, MONTH_KEYS[m[2].slice(0, 3)], Number(m[1]));
    if (d < t) d = new Date(y + 1, d.getMonth(), d.getDate());
    return out(d, m[0]);
  }
  m = /\b(\d{1,2})\/(\d{1,2})\b/.exec(s);
  if (m) {
    const r = valid(t.getFullYear(), Number(m[2]), Number(m[1]));
    if (r) { let d = fromIso(r); if (d < t) d = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()); return out(d, m[0]); }
  }
  m = /\b(?:el\s+)?(?:(proximo|que viene)\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(\s+(?:que viene|proximo))?\b/.exec(s);
  if (m) {
    const target = WEEKDAY_RE[m[2]];
    let diff = (target - t.getDay() + 7) % 7;
    if (diff === 0) diff = 7; // "el viernes" said on a Friday means next Friday
    const d = new Date(t); d.setDate(d.getDate() + diff);
    return out(d, m[0].trim());
  }
  if (/\bhoy\b/.test(s)) return out(t, 'hoy');
  if (/\bfin(?:al)?\s+de(?:l)?\s+mes\b/.test(s)) return out(new Date(t.getFullYear(), t.getMonth() + 1, 0), 'fin de mes');
  if (/\bquincena\b/.test(s)) {
    const d = t.getDate() < 15 ? new Date(t.getFullYear(), t.getMonth(), 15) : new Date(t.getFullYear(), t.getMonth() + 1, 0);
    return out(d, 'la quincena');
  }
  if (/\b(proxima semana|semana que viene)\b/.test(s)) {
    const d = new Date(t); d.setDate(d.getDate() + ((8 - t.getDay()) % 7 || 7));
    return out(d, 'la próxima semana');
  }
  m = /\b(?:el\s+)(\d{1,2})\b(?!\s*(?:%|mil|pesos|rd|\$))/.exec(s);
  if (m) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) {
      let d = new Date(t.getFullYear(), t.getMonth(), day);
      if (d < t) d = new Date(t.getFullYear(), t.getMonth() + 1, day);
      return out(d, m[0]);
    }
  }
  return null;
}

// ---------- Money ----------

/** "RD$45,000.00", "45.000,50", "45 mil", "1.2 millones" → number (pesos), or null. */
export function parseMoney(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = strip(v).replace(/rd\$|us\$|dop|rd|\$|pesos?/g, '').trim();
  if (!s) return null;
  let mult = 1;
  if (/\bmillon(es)?\b/.test(s)) { mult = 1e6; s = s.replace(/\bmillon(es)?\b/, '').trim(); } else if (/\bmil\b/.test(s)) { mult = 1e3; s = s.replace(/\bmil\b/, '').trim(); }
  s = s.replace(/\s/g, '');
  if (!/^-?[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = /,\d{3}$/.test(s) || (s.match(/,/g) || []).length > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (lastDot >= 0 && ((s.match(/\./g) || []).length > 1 || (/\.\d{3}$/.test(s) && mult === 1 && s.length > 5))) {
    s = s.replace(/\./g, '');
  }
  const n = Number(s) * mult;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** All peso amounts mentioned in a message ("te mando 20 mil hoy y 25,000 el viernes"). */
export function findAmounts(text) {
  const s = strip(text);
  const out = [];
  const re = /(?:rd\$|\$)?\s?(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(\s?(?:mil|millones?))?/g;
  let m;
  while ((m = re.exec(s))) {
    const raw = m[0];
    const n = parseMoney(m[1] + (m[2] || ''));
    const before = s.slice(Math.max(0, m.index - 3), m.index);
    // Skip dates (15/11), weekdays numbers in "el 15", and small counts without money context.
    if (/\d\/$/.test(before) || /^\/\d/.test(s.slice(m.index + raw.length, m.index + raw.length + 2))) continue;
    if (n == null) continue;
    if (n < 100 && !m[2] && !/\$/.test(raw)) continue;
    out.push(n);
  }
  return out;
}

const nf = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 0 });
export const money = (n) => `RD$${nf.format(Math.round(Number(n) || 0))}`;
export function moneyShort(n) {
  const v = Math.round(Number(n) || 0);
  if (Math.abs(v) >= 1e6) return `RD$${(v / 1e6).toFixed(v % 1e6 === 0 ? 0 : 1)}M`;
  if (Math.abs(v) >= 1e4) return `RD$${Math.round(v / 1e3)}K`;
  return money(v);
}

// ---------- Accounts ----------

export const balance = (a) => Math.max(0, Math.round(((Number(a.amount) || 0) - (Number(a.paid) || 0)) * 100) / 100);

/**
 * Status, in this order: paid, disputed, promised (an open promise), partial, overdue, due soon, current.
 * A promise whose date passed without full payment counts as broken: the account is overdue again.
 */
export function statusOf(a, today = todayIso()) {
  if (balance(a) <= 0) return 'paid';
  if (a.disputed) return 'disputed';
  if (a.promise?.date && a.promise.date >= today) return 'promised';
  if (a.promise?.date && a.promise.date < today) return 'broken';
  if (Number(a.paid) > 0) return 'partial';
  if (a.due && a.due < today) return 'overdue';
  if (a.due && daysBetween(today, a.due) <= 3) return 'due_soon';
  return 'current';
}

export const STATUS_LABEL = {
  paid: 'Pagado', disputed: 'En disputa', promised: 'Prometió pagar', broken: 'Promesa vencida', partial: 'Pago parcial',
  overdue: 'Vencido', due_soon: 'Vence pronto', current: 'Al día',
};

export const daysOverdue = (a, today = todayIso()) => (a.due && a.due < today ? daysBetween(a.due, today) : 0);

/** Contact rules (Remote Config can change them): quiet hours, cool-down, opt-out. */
export const POLICY = { cooldownDays: 3, quietStart: 19, quietEnd: 8, maxDaily: 25 };

export function canMessage(a, now = new Date(), policy = POLICY) {
  if (a.optOut) return { ok: false, why: 'opt_out' };
  const h = now.getHours();
  if (h >= policy.quietStart || h < policy.quietEnd) return { ok: false, why: 'quiet_hours' };
  if (a.lastContact) {
    const d = daysBetween(a.lastContact, iso(now));
    if (d < policy.cooldownDays && !(a.promise?.date && a.promise.date <= iso(now))) return { ok: false, why: 'cooldown', days: policy.cooldownDays - d };
  }
  return { ok: true };
}

/**
 * Daily collection priority, 0–100, with the reasons a person can read.
 * Weighs: how much is owed (relative to the biggest debt), days overdue, broken promises,
 * a promise due today, unanswered reminders, a dispute (resolve before collecting), opt-out.
 */
export function priority(a, ctx = {}, today = todayIso()) {
  const st = statusOf(a, today);
  const bal = balance(a);
  const reasons = [];
  if (st === 'paid') return { score: 0, action: 'none', reasons: ['paid'], status: st };
  const maxBal = Math.max(ctx.maxBalance || bal, 1);
  let score = 35 * Math.sqrt(bal / maxBal);
  const od = daysOverdue(a, today);
  if (od > 0) { score += 30 * Math.min(od, 90) / 90; reasons.push(od > 60 ? 'very_late' : 'late'); }
  const broken = Number(a.promisesBroken) || 0;
  if (st === 'broken') { score += 15; reasons.push('promise_missed'); }
  if (broken > 0) { score += Math.min(broken, 2) * 7; reasons.push('broke_before'); }
  if (a.promise?.date === today) { score += 18; reasons.push('promise_today'); }
  const unanswered = (a.contacts || 0) >= 2 && !(a.history || []).some((h) => h.kind === 'reply');
  if (unanswered) { score += 10; reasons.push('no_answer'); }
  if (st === 'partial') { score += 4; reasons.push('paying_in_parts'); }
  if (st === 'due_soon') { score = Math.max(score, 12); reasons.push('due_soon'); }
  if (bal >= maxBal * 0.6) reasons.unshift('big_balance');

  let action = 'remind';
  if (st === 'disputed') { action = 'resolve'; reasons.unshift('disputed'); score = Math.max(score * 0.8, 30); }
  else if (st === 'promised' && a.promise.date > today) { action = 'wait'; score *= 0.35; reasons.unshift('promise_open'); }
  else if (st === 'current') { action = 'none'; score *= 0.2; }
  else if (st === 'due_soon') action = 'friendly';
  if (a.optOut) { action = 'call'; reasons.unshift('opt_out'); }
  const can = canMessage(a, ctx.now || new Date(), ctx.policy || POLICY);
  if (action === 'remind' && !can.ok && can.why === 'cooldown') { action = 'wait'; score *= 0.5; reasons.unshift('contacted_recently'); }
  return { score: Math.round(Math.min(100, score)), action, reasons: [...new Set(reasons)], status: st };
}

export const REASON_LABEL = {
  paid: 'Pagado', very_late: 'Más de 60 días vencido', late: 'Atrasado', promise_missed: 'No cumplió la promesa',
  broke_before: 'Ya incumplió antes', promise_today: 'Prometió pagar hoy', no_answer: 'No responde', paying_in_parts: 'Está abonando',
  due_soon: 'Vence en 3 días o menos', big_balance: 'Saldo grande', disputed: 'Disputa abierta: aclarar antes de cobrar',
  promise_open: 'Tiene promesa vigente', opt_out: 'Pidió no recibir mensajes: llamar o visitar', contacted_recently: 'Contactado hace poco',
};
export const ACTION_LABEL = {
  remind: 'Enviar recordatorio', friendly: 'Recordatorio amable', resolve: 'Aclarar disputa', wait: 'Esperar', call: 'Llamar', none: 'Nada hoy',
};

/** Today's list: who to contact, most urgent first. */
export function todayList(accounts, ctx = {}, today = todayIso()) {
  const open = accounts.filter((a) => balance(a) > 0);
  const maxBalance = Math.max(1, ...open.map(balance));
  return open
    .map((a) => ({ a, p: priority(a, { ...ctx, maxBalance }, today) }))
    .filter((x) => ['remind', 'friendly', 'resolve', 'call'].includes(x.p.action))
    .sort((x, y) => y.p.score - x.p.score || balance(y.a) - balance(x.a));
}

// ---------- Dashboard ----------

export function metrics(accounts, payments = [], today = todayIso()) {
  const open = accounts.filter((a) => balance(a) > 0);
  const month = today.slice(0, 7);
  const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
  const by = (st) => open.filter((a) => statusOf(a, today) === st);
  const overdueSet = open.filter((a) => ['overdue', 'broken', 'partial', 'disputed'].includes(statusOf(a, today)) && a.due && a.due < today);
  const confirmed = payments.filter((p) => p.confirmed);
  const aging = { '1–30': 0, '31–60': 0, '61–90': 0, '90+': 0 };
  for (const a of overdueSet) {
    const d = daysOverdue(a, today);
    aging[d <= 30 ? '1–30' : d <= 60 ? '31–60' : d <= 90 ? '61–90' : '90+'] += balance(a);
  }
  const weeks = [];
  for (let i = 5; i >= 0; i--) {
    const end = addDays(today, -7 * i);
    const start = addDays(end, -6);
    weeks.push({ start, end, total: sum(confirmed.filter((p) => p.date >= start && p.date <= end), (p) => p.amount) });
  }
  const recovered = sum(confirmed.filter((p) => String(p.date).startsWith(month)), (p) => p.amount);
  const outstanding = sum(open, balance);
  return {
    outstanding,
    overdue: sum(overdueSet, balance),
    recovered,
    promised: sum(by('promised'), balance),
    disputed: sum(by('disputed'), balance),
    attention: todayList(accounts, {}, today).length,
    customers: new Set(open.map((a) => a.customer)).size,
    aging,
    weeks,
    rate: recovered + outstanding > 0 ? recovered / (recovered + outstanding) : 0,
    promisesThisWeek: open.filter((a) => a.promise?.date && a.promise.date >= today && a.promise.date <= addDays(today, 7))
      .sort((x, y) => x.promise.date.localeCompare(y.promise.date)),
  };
}

// ---------- Privacy: redaction before anything goes to the cloud ----------

/**
 * Replaces personal data with placeholders: names you pass, phone numbers, Dominican cédulas,
 * e-mails and long account numbers. Amounts and dates stay (the cloud model needs them).
 * Returns { text, map, count }. restore() puts the real values back on the device.
 */
export function redact(text, names = []) {
  let out = String(text || '');
  const map = {};
  let count = 0;
  const put = (tag, value) => {
    const existing = Object.keys(map).find((k) => map[k] === value);
    if (existing) return existing;
    const n = Object.keys(map).filter((k) => k.startsWith(`[${tag}`)).length + 1;
    const key = n === 1 ? `[${tag}]` : `[${tag}_${n}]`;
    map[key] = value;
    return key;
  };
  const sub = (re, tag) => { out = out.replace(re, (m) => { count++; return put(tag, m); }); };
  sub(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'EMAIL');
  sub(/\b\d{3}-?\d{7}-?\d\b/g, 'CEDULA');
  sub(/(?:\+?1[\s-]?)?\(?(?:809|829|849)\)?[\s-]?\d{3}[\s-]?\d{4}\b/g, 'TEL');
  sub(/\b\d{9,20}\b/g, 'CUENTA');
  for (const { name, tag } of names.filter((x) => x?.name && x.name.trim().length > 1)) {
    const parts = [name.trim(), ...name.trim().split(/\s+/).filter((w) => w.length > 2 && !STOP_NAME.has(strip(w)))];
    for (const p of [...new Set(parts)].sort((x, y) => y.length - x.length)) {
      const re = new RegExp(`(?<![\\p{L}])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu');
      out = out.replace(re, (m) => { count++; return put(tag, p === name.trim() ? name.trim() : m); });
    }
  }
  return { text: out, map, count };
}
const STOP_NAME = new Set(['srl', 'sas', 'sa', 'eirl', 'del', 'los', 'las', 'de', 'la', 'el', 'y', 'trading', 'supplies', 'construccion',
  'construction', 'electronics', 'ferreteria', 'materiales', 'comercial', 'distribuidora', 'grupo', 'inversiones', 'servicios', 'auto', 'repuestos']);

export function restore(text, map) {
  let out = String(text || '');
  for (const [k, v] of Object.entries(map || {}).sort((a, b) => b[0].length - a[0].length)) out = out.split(k).join(v);
  return out;
}

// ---------- Customer replies (rule check that runs next to the model) ----------

export const INTENTS = ['promise_to_pay', 'claims_paid', 'partial_payment', 'dispute', 'hardship', 'ask_info', 'opt_out', 'refuse', 'other'];
export const INTENT_LABEL = {
  promise_to_pay: 'Promete pagar', claims_paid: 'Dice que ya pagó', partial_payment: 'Ofrece pago parcial', dispute: 'Disputa la factura',
  hardship: 'Dificultad para pagar', ask_info: 'Pide información', opt_out: 'Pide no recibir mensajes', refuse: 'Se niega a pagar', other: 'Otro',
};
const INTENT_RULES = [
  ['opt_out', /\b(no me (escriban|escribas|manden|mandes|molesten|molestes)|dejen? de (escribir|mandar|molestar)|baja de (la )?lista|no quiero (recibir )?(mas )?mensajes|^\s*no\s*$|^\s*stop\s*$)/],
  ['refuse', /\b(no (voy|pienso) (a )?pagar|no les? debo nada|no te voy a pagar)\b/],
  ['dispute', /\b(no (te |les? )?debo|factura (esta |viene )?(mal|equivocada)|cobrando de mas|cobro de mas|no (lo |la |los )?recibi|nunca (me )?llego|devolvi|mercancia (danada|defectuosa)|esta mal (la|el)|reclamo|error en (la )?factura)\b/],
  ['claims_paid', /\b(ya (te |le |les )?(hice|mande|envie|deposite|transferi|pague|realice|saque)|ya (esta|quedo) pago|te (mando|envio|paso) (el )?(comprobante|voucher|recibo)|comprobante|transferencia (hecha|realizada|lista)|ya se (pago|deposito))\b/],
  ['partial_payment', /\b(la mitad|una parte|un abono|abonar|abono|en (dos|tres|2|3) (pagos|partes|cuotas)|cuotas|poco a poco)\b/],
  ['promise_to_pay', /\b(te (pago|transfiero|deposito|mando|envio|saldo)|le (pago|transfiero|deposito)|voy a (pagar|transferir|depositar)|pago (el|la|este|mañana|manana|hoy)|para el (lunes|martes|miercoles|jueves|viernes|sabado)|sin falta|cuenta con (eso|ello))\b/],
  ['hardship', /\b(no tengo|estoy (corto|apretado|sin)|situacion (dificil|complicada)|me (pagan|van a pagar)|esperando que me paguen|dame (un |unos )?(dias|plazo|chance)|mas tiempo|enfermo|hospital)\b/],
  ['ask_info', /(cuanto (es|debo|te debo|sale)|que factura|(mandame|enviame|manda|envia) (la|el) (factura|estado)|estado de cuenta|numero de cuenta|a que cuenta|donde (te )?(deposito|pago)|\?)/],
];

/** Rule-based intents found in a reply (all that match, strongest first). */
export function ruleIntents(text) {
  const s = strip(text);
  return INTENT_RULES.filter(([, re]) => re.test(s)).map(([k]) => k);
}

/** Next step suggested for a reply intent. */
export function nextStep(intent, promiseDate, today = todayIso()) {
  switch (intent) {
    case 'promise_to_pay': return { code: 'follow_up', date: promiseDate ? addDays(promiseDate, 1) : addDays(today, 3), label: 'Registrar promesa y dar seguimiento' };
    case 'partial_payment': return { code: 'plan', date: promiseDate || addDays(today, 3), label: 'Acordar abonos y registrar el primero' };
    case 'claims_paid': return { code: 'ask_receipt', date: today, label: 'Pedir y verificar el comprobante (no marcar pagado aún)' };
    case 'dispute': return { code: 'resolve', date: today, label: 'Pausar cobro y revisar la factura con el cliente' };
    case 'hardship': return { code: 'offer_plan', date: addDays(today, 2), label: 'Ofrecer un plan de pagos' };
    case 'ask_info': return { code: 'send_info', date: today, label: 'Enviar factura o estado de cuenta' };
    case 'opt_out': return { code: 'stop', date: null, label: 'Dejar de enviar mensajes (respetar baja)' };
    case 'refuse': return { code: 'escalate', date: today, label: 'Revisión del dueño: llamar o visitar' };
    default: return { code: 'review', date: today, label: 'Leer y decidir' };
  }
}

// ---------- Payment proof verification ----------

export const BANKS = ['Banreservas', 'Banco Popular', 'BHD', 'Scotiabank', 'APAP', 'Banesco', 'Banco Santa Cruz', 'Promerica', 'BDI',
  'Banco Caribe', 'Vimenca', 'Banco López de Haro', 'Ademi', 'Asociación Cibao', 'Qik', 'Alaver', 'Lafise', 'Citibank'];

function tokens(s) { return strip(s).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP_NAME.has(w)); }
export function nameMatch(a, b) {
  const x = tokens(a);
  const y = new Set(tokens(b));
  if (!x.length || !y.size) return null;
  return x.filter((w) => y.has(w)).length / Math.min(x.length, y.size);
}

/**
 * Checks a payment receipt read by the AI against the open accounts and earlier payments.
 * Returns { verdict: 'match' | 'review' | 'suspicious', account, kind, flags[] }.
 * It never marks money as received: the owner confirms after checking the bank.
 */
export function verifyReceipt(r, { accounts = [], payments = [], business = {}, accountId = null, today = todayIso() } = {}) {
  const flags = [];
  const add = (code, level, extra = {}) => flags.push({ code, level, ...extra });
  const amount = parseMoney(r.amount);
  const date = r.date ? parseCellDate(r.date, today) : null;
  const ref = String(r.reference || '').replace(/\s/g, '').toUpperCase();

  if (amount == null || amount <= 0) add('no_amount', 'red');
  if (!date) add('no_date', 'amber');
  else if (date > today) add('future_date', 'red', { date });
  else if (daysBetween(date, today) > 30) add('old_date', 'amber', { days: daysBetween(date, today) });
  if (!ref) add('no_reference', 'amber');
  else if (!/^[A-Z0-9-]{6,24}$/.test(ref)) add('odd_reference', 'amber');
  else if (payments.some((p) => String(p.reference || '').replace(/\s/g, '').toUpperCase() === ref)) add('duplicate_reference', 'red', { reference: ref });
  if (r.status && /pendiente|en proceso|programad|retenid|rechazad|fallid|pending|scheduled|failed/i.test(r.status)) add('not_completed', 'red', { status: r.status });
  if (r.beneficiary && business.name) {
    const m = Math.max(nameMatch(r.beneficiary, business.name) ?? 1, nameMatch(r.beneficiary, business.owner || '') ?? 0);
    if (m < 0.5) add('beneficiary_mismatch', 'red', { beneficiary: r.beneficiary });
  }
  if (r.bank && !BANKS.some((b) => nameMatch(b, r.bank) >= 0.5 || strip(r.bank).includes(strip(b)))) add('unknown_bank', 'amber', { bank: r.bank });
  if (r.looks_edited === true) add('looks_edited', 'red');
  if (r.editor_software) add('editor_metadata', 'amber', { editor: r.editor_software });
  if (r.currency && /usd|us\$|dolar/i.test(r.currency)) add('other_currency', 'amber');

  // Which invoice does it pay?
  const open = accounts.filter((a) => balance(a) > 0);
  let account = accountId ? open.find((a) => a.id === accountId) : null;
  let kind = 'none';
  if (!account && amount) {
    account = open.find((a) => Math.abs(balance(a) - amount) < 1)
      || (r.sender ? open.find((a) => nameMatch(r.sender, a.customer) >= 0.5) : null);
  }
  if (account && amount) {
    const bal = balance(account);
    kind = Math.abs(bal - amount) < 1 ? 'exact' : amount < bal ? 'partial' : 'over';
    if (kind === 'over') add('more_than_owed', 'amber', { balance: bal });
    if (kind === 'partial') add('partial_amount', 'amber', { balance: bal });
    if (r.sender && nameMatch(r.sender, account.customer) === 0) add('sender_differs', 'amber', { sender: r.sender });
    if (date && account.issued && date < account.issued) add('before_invoice', 'red');
  } else if (amount) add('no_matching_invoice', 'amber');

  const verdict = flags.some((f) => f.level === 'red') ? 'suspicious' : flags.some((f) => f.level === 'amber') ? 'review' : 'match';
  return { verdict, account: account || null, kind, amount, date, reference: ref, flags };
}

export const FLAG_LABEL = {
  no_amount: 'No se ve el monto', no_date: 'No se ve la fecha', future_date: 'La fecha es futura', old_date: 'Transferencia de hace más de 30 días',
  no_reference: 'Sin número de referencia', odd_reference: 'Referencia con formato raro', duplicate_reference: 'Esta referencia ya se usó en otro pago',
  not_completed: 'La transferencia no aparece como completada', beneficiary_mismatch: 'El beneficiario no es tu negocio',
  unknown_bank: 'Banco no reconocido', looks_edited: 'La imagen parece editada', other_currency: 'Moneda distinta a pesos',
  more_than_owed: 'Monto mayor que lo adeudado', partial_amount: 'Pago parcial', sender_differs: 'El remitente no es el cliente',
  before_invoice: 'Pago fechado antes de la factura', editor_metadata: 'La imagen pasó por un editor de fotos', no_matching_invoice: 'No coincide con ninguna factura abierta',
};
export const VERDICT_LABEL = { match: 'Coincide', review: 'Revisar', suspicious: 'Sospechoso' };

// ---------- Messages (template fallback, and the guard every AI draft must pass) ----------

export const TONES = ['amable', 'firme', 'final'];
export const firstName = (customer) => {
  const w = String(customer || '').trim().split(/\s+/)[0] || '';
  return w.length > 2 && !STOP_NAME.has(strip(w)) ? w : String(customer || '').trim();
};

export function templateMessage(a, biz = {}, tone = 'amable', today = todayIso()) {
  const bal = money(balance(a));
  const inv = a.invoice ? ` (factura ${a.invoice})` : '';
  const due = a.due ? fmtDate(a.due) : null;
  const pay = biz.bank ? `\nPuedes pagar por transferencia a: ${biz.bank}.` : '';
  const sign = biz.name ? `\n— ${biz.name}` : '';
  const hi = `Hola ${firstName(a.customer)}`;
  const st = statusOf(a, today);
  let body;
  if (st === 'due_soon') body = `${hi}, te recordamos que el saldo de ${bal}${inv} vence el ${due}. ¡Gracias por tu preferencia!`;
  else if (st === 'broken') body = `${hi}, el ${fmtDate(a.promise.date)} quedamos en recibir el pago de ${bal}${inv} y aún no lo vemos reflejado. ¿Nos confirmas una nueva fecha?`;
  else if (tone === 'final') body = `${hi}, el saldo de ${bal}${inv} tiene ${daysOverdue(a, today)} días vencido. Necesitamos acordar el pago esta semana para mantener tu crédito activo. ¿Qué día puedes pagar?`;
  else if (tone === 'firme') body = `${hi}, la factura de ${bal}${inv} venció el ${due}. Te pedimos realizar el pago o indicarnos una fecha exacta esta semana.`;
  else body = `${hi}, esperamos que estés bien. Queríamos dar seguimiento a ${bal}${inv}${due ? `, que venció el ${due}` : ''}. ¿Podrías confirmarnos si tienes previsto realizar el pago esta semana?`;
  return `${body}${pay}${sign}\n${OPT_OUT_LINE}`;
}
export const OPT_OUT_LINE = 'Si prefieres no recibir estos recordatorios, responde NO.';

const THREAT_RE = /\b(demanda|demandar|abogad|tribunal|polic[ií]a|c[aá]rcel|preso|buró|data ?cr[eé]dito|embarg|vergüenza|publicar|exponer|familia|jefe|trabajo|amenaz)/i;

/**
 * Every AI-written reminder must pass this before the owner sees it:
 * the exact balance, no threats or third parties, short enough for WhatsApp, and the opt-out line.
 * Returns { ok, text, problems[] } and adds the opt-out line if the model forgot it.
 */
export function guardMessage(text, a) {
  const problems = [];
  let t = String(text || '').trim().replace(/^["“]|["”]$/g, '');
  if (!t) return { ok: false, text: '', problems: ['empty'] };
  const want = Math.round(balance(a));
  const amounts = findAmounts(t).map(Math.round);
  if (!amounts.includes(want)) problems.push('wrong_amount');
  if (amounts.some((n) => n > want * 1.01 && n !== want)) problems.push('extra_amount');
  if (THREAT_RE.test(t)) problems.push('threat');
  if (t.length > 700) problems.push('too_long');
  if (!/responde\s+no\b/i.test(strip(t))) t = `${t}\n${OPT_OUT_LINE}`;
  return { ok: problems.length === 0, text: t, problems };
}

/** WhatsApp click-to-chat link. Dominican numbers get the +1 country code. */
export function waLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10 && /^(809|829|849)/.test(d)) d = `1${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

// ---------- Spreadsheet import ----------

/** Splits CSV/TSV text (quotes, commas or semicolons) into rows. */
export function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const first = src.split(/\r?\n/)[0] || '';
  const delim = (first.match(/\t/g) || []).length > 0 ? '\t' : (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

export const FIELDS = ['customer', 'amount', 'paid', 'balance', 'due', 'issued', 'invoice', 'phone', 'notes'];
const SYNONYMS = {
  customer: ['cliente', 'nombre', 'razon social', 'customer', 'name', 'deudor', 'comprador', 'empresa'],
  balance: ['saldo', 'balance', 'pendiente', 'adeudado', 'por cobrar', 'deuda', 'owed', 'outstanding'],
  amount: ['monto', 'total', 'importe', 'valor', 'amount', 'facturado', 'monto factura'],
  paid: ['pagado', 'abonado', 'abono', 'abonos', 'paid', 'cobrado'],
  due: ['vence', 'vencimiento', 'fecha venc', 'fecha limite', 'due', 'vto', 'plazo'],
  issued: ['fecha', 'emision', 'fecha factura', 'issued', 'date', 'fecha emision'],
  invoice: ['factura', 'no.', 'num', 'numero', 'ncf', 'invoice', 'doc', 'documento', '#'],
  phone: ['telefono', 'tel', 'celular', 'whatsapp', 'movil', 'phone', 'contacto', 'cel'],
  notes: ['nota', 'notas', 'comentario', 'observacion', 'observaciones', 'notes'],
};

/** Guesses which column holds what from the header names. Returns { field: columnIndex }. */
export function guessColumns(headers) {
  const h = headers.map((x) => strip(x).replace(/[_:]/g, ' ').trim());
  const map = {};
  const used = new Set();
  for (const field of ['customer', 'balance', 'amount', 'paid', 'due', 'issued', 'invoice', 'phone', 'notes']) {
    let best = -1;
    let bestScore = 0;
    h.forEach((col, i) => {
      if (used.has(i)) return;
      for (const syn of SYNONYMS[field]) {
        const sc = col === syn ? 3 : col.startsWith(syn) ? 2 : col.includes(syn) ? 1 : 0;
        if (sc > bestScore) { best = i; bestScore = sc; }
      }
    });
    if (best >= 0) { map[field] = best; used.add(best); }
  }
  return map;
}

/** Turns spreadsheet rows into accounts with a column map. Skips totals and empty rows; reports what it skipped. */
export function rowsToAccounts(rows, map, today = todayIso()) {
  const out = [];
  const skipped = [];
  rows.forEach((r, i) => {
    const get = (f) => (map[f] != null ? r[map[f]] : undefined);
    const customer = String(get('customer') ?? '').trim();
    if (!customer || /^(total|totales|suma|subtotal|gran total)\b/i.test(strip(customer))) { skipped.push({ row: i + 2, why: customer ? 'total' : 'no_customer' }); return; }
    let amount = parseMoney(get('amount'));
    const paid = parseMoney(get('paid')) || 0;
    const bal = parseMoney(get('balance'));
    if (amount == null && bal != null) amount = bal + paid;
    if (amount == null || amount <= 0) { skipped.push({ row: i + 2, why: 'no_amount' }); return; }
    const paidFinal = bal != null && amount != null && map.paid == null ? Math.max(0, amount - bal) : Math.min(paid, amount);
    out.push({
      customer: customer.slice(0, 80),
      amount,
      paid: paidFinal,
      due: parseCellDate(get('due'), today) || null,
      issued: parseCellDate(get('issued'), today) || null,
      invoice: String(get('invoice') ?? '').trim().slice(0, 30) || null,
      phone: String(get('phone') ?? '').replace(/[^\d+]/g, '').slice(0, 16) || null,
      notes: String(get('notes') ?? '').trim().slice(0, 300) || null,
    });
  });
  return { accounts: out, skipped };
}

/** Checks an AI-read ledger: every line needs a name and a positive amount; a written total must add up. */
export function checkLedger(rows, writtenTotal = null) {
  const clean = [];
  const problems = [];
  for (const r of rows || []) {
    const customer = String(r.customer || '').trim();
    const amount = parseMoney(r.amount);
    if (/^(total|suma|subtotal)\b/i.test(strip(customer))) { problems.push({ code: 'total_row_removed', customer }); continue; }
    if (!customer) { problems.push({ code: 'no_name', amount }); continue; }
    if (amount == null || amount <= 0) { problems.push({ code: 'no_amount', customer }); continue; }
    clean.push({ ...r, customer: customer.slice(0, 80), amount });
  }
  const sum = clean.reduce((s, r) => s + r.amount, 0);
  const total = parseMoney(writtenTotal);
  const totalOk = total == null ? null : Math.abs(total - sum) < 1;
  if (totalOk === false) problems.push({ code: 'total_mismatch', written: total, sum });
  return { rows: clean, sum, totalOk, problems };
}
