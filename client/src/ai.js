// CobroFlow hybrid AI engine (Firebase AI Logic: Gemini Nano on the device + Gemini in the cloud).
//
// The router decides per task, and says why:
//  - Ledger photos and payment receipts are read by Gemini Nano on this device. The cloud reads a photo
//    only as a second opinion, only when the owner says yes, and the photo is re-encoded first (no GPS/EXIF).
//  - Customer replies are understood on the device. Long, mixed or unsure replies go to cloud Gemini
//    *after* names, phones, cédulas and account numbers are replaced with placeholders.
//  - Simple reminders are written on the device. Hard cases (disputes, broken promises) are written by
//    the cloud model on redacted facts, and the real names are put back here, on the device.
//  - Numbers, dates, priorities and verdicts are never the model's job: rules.js computes them.
// Every call is logged for the Hybrid Inspector: where it ran, which model, how long, bytes sent, what was redacted.
import { getGenerativeModel, InferenceMode, InferenceSource, Schema } from 'firebase/ai';
import { ai, settings } from './firebase.js';
import { L, lang } from './i18n.js';
import {
  INTENTS, balance, checkLedger, daysOverdue, findAmounts, fmtDate, guardMessage, money, nextStep, parsePromiseDate,
  redact, restore, ruleIntents, statusOf, templateMessage, todayIso, verifyReceipt, STATUS_LABEL,
} from './rules.js';

const TIMEOUT_MS = 180000; // the first on-device call on a CPU-only laptop includes loading the model

// ---------- Inspector ----------

const listeners = new Set();
export const inspector = { entries: [], totals: { device: 0, cloud: 0, bytesOut: 0, redacted: 0, kept: 0 } };
export function onInspect(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function logCall(entry) {
  const e = { id: Math.random().toString(36).slice(2, 10), at: Date.now(), ...entry };
  inspector.entries.unshift(e);
  inspector.entries.length = Math.min(inspector.entries.length, 80);
  const t = inspector.totals;
  if (e.source === 'on_device') t.device++;
  else if (e.source === 'in_cloud') t.cloud++;
  t.bytesOut += e.bytesOut || 0;
  t.redacted += e.redacted || 0;
  if (e.source === 'on_device') t.kept += e.bytesIn || 0;
  listeners.forEach((fn) => { try { fn(e); } catch { /* ignore */ } });
  return e;
}

// ---------- Models ----------

const S = Schema;
const LEDGER_DEVICE = {
  type: 'object',
  properties: {
    rows: { type: 'array', maxItems: 40, items: { type: 'object', properties: {
      customer: { type: 'string' }, amount: { type: 'string' }, due: { type: 'string' }, invoice: { type: 'string' }, phone: { type: 'string' }, note: { type: 'string' },
    }, required: ['customer', 'amount'] } },
    written_total: { type: 'string' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['rows', 'confidence'],
};
const LEDGER_CLOUD = S.object({
  properties: {
    rows: S.array({ items: S.object({ properties: { customer: S.string(), amount: S.string(), due: S.string(), invoice: S.string(), phone: S.string(), note: S.string() }, optionalProperties: ['due', 'invoice', 'phone', 'note'] }) }),
    written_total: S.string(),
    confidence: S.number(),
  },
  optionalProperties: ['written_total'],
});
const RECEIPT_DEVICE = {
  type: 'object',
  properties: {
    is_receipt: { type: 'boolean' }, amount: { type: 'string' }, currency: { type: 'string' }, date: { type: 'string' },
    reference: { type: 'string' }, bank: { type: 'string' }, beneficiary: { type: 'string' }, sender: { type: 'string' },
    status: { type: 'string' }, looks_edited: { type: 'boolean' }, notes: { type: 'string' }, confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['is_receipt', 'amount', 'date', 'reference', 'confidence'],
};
const RECEIPT_CLOUD = S.object({
  properties: {
    is_receipt: S.boolean(), amount: S.string(), currency: S.string(), date: S.string(), reference: S.string(), bank: S.string(),
    beneficiary: S.string(), sender: S.string(), status: S.string(), looks_edited: S.boolean(), notes: S.string(), confidence: S.number(),
  },
  optionalProperties: ['currency', 'bank', 'beneficiary', 'sender', 'status', 'notes'],
});
const REPLY_DEVICE = {
  type: 'object',
  properties: {
    intent: { type: 'string', enum: INTENTS },
    other_intents: { type: 'array', maxItems: 3, items: { type: 'string', enum: INTENTS } },
    amount_text: { type: 'string' },
    date_phrase: { type: 'string' },
    summary: { type: 'string' },
    mood: { type: 'string', enum: ['calm', 'worried', 'annoyed', 'angry'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['intent', 'summary', 'confidence'],
};
const REPLY_CLOUD = S.object({
  properties: {
    intent: S.enumString({ enum: INTENTS }),
    other_intents: S.array({ items: S.enumString({ enum: INTENTS }) }),
    amount_text: S.string(), date_phrase: S.string(), summary: S.string(),
    mood: S.enumString({ enum: ['calm', 'worried', 'annoyed', 'angry'] }),
    confidence: S.number(),
  },
  optionalProperties: ['other_intents', 'amount_text', 'date_phrase', 'mood'],
});
const COLS_DEVICE = {
  type: 'object',
  properties: Object.fromEntries(['customer', 'amount', 'balance', 'paid', 'due', 'issued', 'invoice', 'phone'].map((k) => [k, { type: 'integer', minimum: -1, maximum: 60 }])),
  required: ['customer', 'amount', 'balance'],
};
const COLS_CLOUD = S.object({ properties: Object.fromEntries(['customer', 'amount', 'balance', 'paid', 'due', 'issued', 'invoice', 'phone'].map((k) => [k, S.integer()])) });

const SHAPES = {
  ledger: { device: LEDGER_DEVICE, cloud: LEDGER_CLOUD, image: true, tokens: 1600, temp: 0.1 },
  receipt: { device: RECEIPT_DEVICE, cloud: RECEIPT_CLOUD, image: true, tokens: 500, temp: 0.1 },
  reply: { device: REPLY_DEVICE, cloud: REPLY_CLOUD, image: false, tokens: 400, temp: 0.1 },
  cols: { device: COLS_DEVICE, cloud: COLS_CLOUD, image: false, tokens: 200, temp: 0 },
  message: { device: null, cloud: null, image: false, tokens: 350, temp: 0.5 },
};

const models = new Map();
const hasPromptApi = () => typeof globalThis.LanguageModel !== 'undefined';

function model(mode, shape, { deep = false } = {}) {
  const cloudModel = deep ? settings.deepModel : settings.cloudModel;
  const key = `${mode}|${shape}|${cloudModel}`;
  if (!models.has(key)) {
    const s = SHAPES[shape];
    const inputs = [{ type: 'text', languages: ['es', 'en'] }];
    if (s.image) inputs.push({ type: 'image' });
    const generationConfig = { temperature: s.temp, maxOutputTokens: s.tokens };
    if (s.cloud) Object.assign(generationConfig, { responseMimeType: 'application/json', responseSchema: s.cloud });
    models.set(key, getGenerativeModel(ai, {
      mode,
      inCloudParams: { model: cloudModel, generationConfig },
      onDeviceParams: {
        createOptions: { expectedInputs: inputs, expectedOutputs: [{ type: 'text', languages: ['es'] }] },
        ...(s.device ? { promptOptions: { responseConstraint: s.device } } : {}),
      },
    }));
  }
  return models.get(key);
}

/** 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported' | 'off' */
export async function deviceStatus(withImage = false) {
  if (!settings.deviceEnabled) return 'off';
  if (!hasPromptApi()) return 'unsupported';
  try {
    const expectedInputs = [{ type: 'text', languages: ['es', 'en'] }];
    if (withImage) expectedInputs.push({ type: 'image' });
    return await globalThis.LanguageModel.availability({ expectedInputs, expectedOutputs: [{ type: 'text', languages: ['es'] }] });
  } catch {
    return 'unavailable';
  }
}

/** Starts the Gemini Nano download (with image input). Must run from a click. */
export async function prepareDevice(onProgress) {
  if (!hasPromptApi()) return false;
  try {
    await model(InferenceMode.PREFER_ON_DEVICE, 'receipt').initializeDeviceModel?.(onProgress);
    return true;
  } catch {
    return false;
  }
}

function withTimeout(p, ms) {
  let t;
  return Promise.race([p.finally(() => clearTimeout(t)), new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]);
}

export function parseJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error('unreadable');
  }
}

const MODE_NAME = {
  [InferenceMode.PREFER_ON_DEVICE]: 'PREFER_ON_DEVICE', [InferenceMode.ONLY_ON_DEVICE]: 'ONLY_ON_DEVICE',
  [InferenceMode.PREFER_IN_CLOUD]: 'PREFER_IN_CLOUD', [InferenceMode.ONLY_IN_CLOUD]: 'ONLY_IN_CLOUD',
};
const textBytes = (parts) => parts.reduce((n, p) => n + (typeof p === 'string' ? new TextEncoder().encode(p).length : Math.round((p.inlineData?.data?.length || 0) * 0.75)), 0);

/**
 * One AI call through Firebase AI Logic. Returns { res, source, ms }.
 * meta goes to the inspector: feature, reason, redacted count, steps, and the exact cloud payload preview.
 */
async function run(mode, shape, parts, meta, opts = {}) {
  const t0 = performance.now();
  // The larger model gets 20 s; if it is busy the caller falls back to the lighter one.
  const r = await withTimeout(model(mode, shape, opts).generateContent(parts), opts.deep ? 20000 : TIMEOUT_MS);
  const ms = Math.round(performance.now() - t0);
  const source = r.response.inferenceSource === InferenceSource.ON_DEVICE ? 'on_device' : 'in_cloud';
  const bytes = textBytes(parts);
  const log = logCall({
    feature: meta.feature,
    source,
    mode: MODE_NAME[mode] || String(mode),
    model: source === 'on_device' ? 'Gemini Nano' : (opts.deep ? settings.deepModel : settings.cloudModel),
    ms,
    bytesOut: source === 'in_cloud' ? bytes : 0,
    bytesIn: bytes,
    redacted: source === 'in_cloud' ? meta.redacted || 0 : 0,
    personalSent: source === 'in_cloud' ? Boolean(meta.personal) : false,
    reason: meta.reason,
    steps: meta.steps?.(source) || [],
    preview: source === 'in_cloud' ? meta.preview || null : null,
  });
  return { res: r.response, source, ms, log };
}

function failLog(feature, reason, err) {
  logCall({ feature, source: 'failed', mode: '-', model: '-', ms: 0, bytesOut: 0, reason, error: String(err?.message || err).slice(0, 120), steps: [] });
}
function ruleLog(feature, reason, steps) {
  logCall({ feature, source: 'rules', mode: 'LOCAL_RULES', model: L('Local rules', 'Reglas locales'), ms: 0, bytesOut: 0, reason, steps });
}

// ---------- 1. Debt intelligence: read a ledger photo ----------

const LEDGER_PROMPT = [
  'Eres CobroFlow. Lee esta foto de una libreta o lista de cuentas por cobrar de un negocio dominicano.',
  'Devuelve una fila por cliente que debe dinero: customer (nombre como está escrito), amount (monto adeudado tal cual, ej. "45,000"),',
  'due (fecha de vencimiento si aparece, tal cual), invoice (número de factura si aparece), phone (si aparece), note (ej. "abonó 5,000").',
  'Si hay una línea de TOTAL, NO la pongas en rows: pon su valor en written_total.',
  'No inventes filas ni números. Si una cifra no se lee bien, ponla igual y baja confidence.',
  'confidence: tu probabilidad honesta (0 a 1) de haber leído todo bien.',
].join('\n');

/**
 * mode: 'private' | 'smart' | 'cloud'. askConsent(reason) → Promise<boolean>.
 * Returns { rows, check, source, trace }.
 */
export async function readLedgerPhoto(photo, { mode = 'smart', askConsent } = {}) {
  const trace = [];
  const parts = [LEDGER_PROMPT, { inlineData: { mimeType: photo.mimeType, data: photo.base64 } }];
  trace.push({ code: 'exif_removed', kb: Math.round(photo.bytes / 1024) });
  const steps = (src) => [L('Ledger photo', 'Foto de libreta'), src === 'on_device' ? L('Gemini Nano (this device)', 'Gemini Nano (este equipo)') : `${L('Cloud Gemini', 'Gemini nube')} (${settings.cloudModel})`, L('Rows extracted', 'Filas extraídas'), L('Local check (sum and total)', 'Validación local (suma y total)'), 'Firestore'];
  let first = null;
  const dev = mode === 'cloud' ? 'skipped' : await deviceStatus(true);
  if (dev === 'available') {
    try {
      const r = await run(InferenceMode.ONLY_ON_DEVICE, 'ledger', parts, { feature: 'ledger_photo', reason: L('Photo read on this device: it never leaves', 'Foto leída en el equipo: no sale de aquí'), steps });
      const d = parseJson(r.res.text());
      first = { ...r, data: d, check: checkLedger(d.rows, d.written_total) };
      trace.push({ code: 'device_done', ms: r.ms, rows: first.check.rows.length });
    } catch (e) {
      trace.push({ code: 'device_failed', msg: String(e.message || e).slice(0, 80) });
      failLog('ledger_photo', L('Gemini Nano could not read the photo', 'Gemini Nano no pudo leer la foto'), e);
    }
  } else if (mode !== 'cloud') trace.push({ code: 'device_missing', status: dev });

  const weak = first && (first.check.rows.length === 0 || first.check.totalOk === false || Number(first.data.confidence) < 0.6);
  if (first && !weak) return { rows: first.check.rows, check: first.check, source: 'on_device', trace };
  if (weak) trace.push({ code: first.check.totalOk === false ? 'total_mismatch' : 'low_confidence' });
  if (mode === 'private') { trace.push({ code: 'private_mode' }); return { rows: first?.check.rows || [], check: first?.check || null, source: first ? 'on_device' : null, trace }; }
  if (!navigator.onLine) { trace.push({ code: 'offline' }); return { rows: first?.check.rows || [], check: first?.check || null, source: first ? 'on_device' : null, trace }; }
  if (!settings.cloudImages) { trace.push({ code: 'cloud_images_off' }); return { rows: first?.check.rows || [], check: first?.check || null, source: first ? 'on_device' : null, trace }; }
  const reason = first ? 'second_read' : mode === 'cloud' ? 'cloud_mode' : 'no_device';
  if (!(await askConsent?.(reason, 'ledger'))) { trace.push({ code: 'consent_no' }); return { rows: first?.check.rows || [], check: first?.check || null, source: first ? 'on_device' : null, trace }; }
  trace.push({ code: 'consent_yes' });
  const r = await run(InferenceMode.ONLY_IN_CLOUD, 'ledger', parts, {
    feature: 'ledger_photo', personal: true,
    reason: first ? L('Cloud second read: the sum did not match or Nano was unsure (with consent)', 'Segunda lectura en la nube: la suma no cuadró o Nano no estaba seguro (con permiso)') : L('No Gemini Nano on this device: cloud read with consent', 'Sin Gemini Nano en este equipo: lectura en la nube con permiso'),
    steps, preview: `${LEDGER_PROMPT}\n[foto re-codificada sin EXIF, ${Math.round(photo.bytes / 1024)} KB]`,
  });
  const d = parseJson(r.res.text());
  const check = checkLedger(d.rows, d.written_total);
  trace.push({ code: 'cloud_done', ms: r.ms, rows: check.rows.length });
  return { rows: check.rows, check, source: 'in_cloud', trace, deviceRows: first?.check.rows };
}

// ---------- Spreadsheet columns the rules could not place ----------

export async function mapColumns(headers, { mode = 'smart' } = {}) {
  const prompt = [
    'These are the column headers of a Dominican accounts-receivable spreadsheet (Spanish or English).',
    `Headers (index: name): ${headers.map((h, i) => `${i}: ${String(h).slice(0, 40)}`).join(' | ')}`,
    'Return the column index for: customer (customer/business name), amount (invoice total), balance (amount still owed),',
    'paid (amount paid), due (due date), issued (invoice date), invoice (invoice number), phone. Use -1 when there is no such column.',
  ].join('\n');
  const steps = (src) => [L('Sheet headers', 'Encabezados de la hoja'), src === 'on_device' ? 'Gemini Nano' : L('Cloud Gemini (headers only)', 'Gemini nube (solo encabezados)'), L('Column map', 'Mapa de columnas'), L('Local import', 'Importación local')];
  const dev = mode === 'cloud' ? 'skipped' : await deviceStatus(false);
  const m = dev === 'available' ? InferenceMode.ONLY_ON_DEVICE : mode === 'private' ? null : InferenceMode.ONLY_IN_CLOUD;
  if (m == null) return null;
  const r = await run(m, 'cols', [prompt], {
    feature: 'map_columns',
    reason: dev === 'available' ? L('Headers read on this device', 'Encabezados leídos en el equipo') : L('No Nano: only column names go to the cloud, no customer data', 'Sin Nano: a la nube solo van los nombres de columnas, ningún dato de clientes'),
    steps, preview: prompt, redacted: 0, personal: false,
  });
  const d = parseJson(r.res.text());
  const out = {};
  for (const [k, v] of Object.entries(d)) if (Number.isInteger(v) && v >= 0 && v < headers.length) out[k] = v;
  return out;
}

// ---------- 2. Collection agent: write the reminder ----------

/** A case is "complex" when it needs judgment the small model handles poorly. */
export function isComplex(a, today = todayIso()) {
  const st = statusOf(a, today);
  const lastReply = [...(a.history || [])].reverse().find((h) => h.kind === 'reply');
  return Boolean(a.disputed || (Number(a.promisesBroken) || 0) >= 2 || st === 'broken'
    || (lastReply && ['hardship', 'dispute', 'refuse', 'partial_payment'].includes(lastReply.intent)));
}

function messageFacts(a, biz, tone, today, names = true) {
  const st = statusOf(a, today);
  const lastReply = [...(a.history || [])].reverse().find((h) => h.kind === 'reply');
  return [
    `Cliente: ${names ? a.customer : '[CLIENTE]'}`,
    `Negocio que cobra: ${names ? (biz.name || 'nuestro negocio') : '[NEGOCIO]'}`,
    `Saldo pendiente EXACTO: ${money(balance(a))}`,
    a.invoice ? `Factura: ${a.invoice}` : '',
    a.due ? `Vencía: ${fmtDate(a.due)} (${daysOverdue(a, today)} días vencido)` : '',
    `Estado: ${STATUS_LABEL[st]}`,
    a.promise?.date ? `Promesa de pago: ${fmtDate(a.promise.date)}${st === 'broken' ? ' (no cumplida)' : ''}` : '',
    Number(a.promisesBroken) ? `Promesas incumplidas antes: ${a.promisesBroken}` : '',
    Number(a.paid) ? `Ya abonó: ${money(a.paid)}` : '',
    a.disputed ? 'El cliente disputa la factura: NO cobres; propón revisar juntos la factura.' : '',
    lastReply ? `Última respuesta del cliente (resumen): ${lastReply.summary || ''}` : '',
    `Tono pedido: ${tone} (amable = cordial; firme = claro y directo; final = último aviso respetuoso)`,
  ].filter(Boolean).join('\n');
}
const MESSAGE_RULES = [
  'Escribe UN mensaje de WhatsApp en español dominicano, tratando de tú, máximo 60 palabras.',
  'Incluye el saldo exacto tal como aparece arriba. No inventes montos, fechas ni datos.',
  'Respetuoso siempre: sin amenazas, sin mencionar abogados, buró de crédito, policía, familia ni trabajo del cliente.',
  'Termina con una pregunta concreta (una fecha de pago). No pongas datos bancarios ni firma: se agregan aparte.',
  'Devuelve solo el texto del mensaje.',
].join('\n');

/**
 * Drafts a reminder. Returns { text, source, complex, guard, trace }.
 * Never sends anything: the owner reads, edits and approves before WhatsApp opens.
 */
export async function draftMessage(a, biz, tone = 'amable', { mode = 'smart', today = todayIso() } = {}) {
  const trace = [];
  const complex = isComplex(a, today);
  const finish = (raw, source) => {
    let text = String(raw || '').trim();
    const extra = [biz.bank ? `Puedes pagar por transferencia a: ${biz.bank}.` : '', biz.name ? `— ${biz.name}` : ''].filter(Boolean).join('\n');
    if (extra) text = `${text}\n${extra}`;
    const g = guardMessage(text, a);
    trace.push({ code: g.ok ? 'guard_ok' : 'guard_failed', problems: g.problems });
    if (!g.ok) {
      ruleLog('draft_message', `${L('The AI draft failed the check', 'El borrador de la IA no pasó la revisión')} (${g.problems.join(', ')}): ${L('using the safe template', 'se usa la plantilla')}`, [L('AI draft', 'Borrador IA'), L('Local check', 'Revisión local'), L('Safe template', 'Plantilla segura')]);
      return { text: templateMessage(a, biz, tone, today), source: 'template', complex, guard: g, trace };
    }
    return { text: g.text, source, complex, guard: g, trace };
  };
  const dev = mode === 'cloud' ? 'skipped' : await deviceStatus(false);
  const useCloud = mode === 'cloud' || (mode === 'smart' && (complex || dev !== 'available'));
  trace.push({ code: complex ? 'complex_case' : 'simple_case' });

  if (!useCloud && dev === 'available') {
    try {
      const prompt = `${messageFacts(a, biz, tone, today, true)}\n\n${MESSAGE_RULES}`;
      const r = await run(InferenceMode.ONLY_ON_DEVICE, 'message', [prompt], {
        feature: 'draft_message', reason: L('Simple case: Gemini Nano writes with the real data, nothing leaves the device', 'Caso sencillo: Gemini Nano escribe con los datos reales sin salir del equipo'),
        steps: () => [L('Customer facts', 'Datos del cliente'), 'Gemini Nano', L('Local check (amount, tone, opt-out)', 'Revisión local (monto, tono, baja)'), L('Owner approval', 'Aprobación del dueño'), 'WhatsApp'],
      });
      trace.push({ code: 'device_done', ms: r.ms });
      return finish(r.res.text(), 'on_device');
    } catch (e) {
      trace.push({ code: 'device_failed' });
      failLog('draft_message', L('Gemini Nano failed', 'Gemini Nano falló'), e);
    }
  }
  if (mode !== 'private' && navigator.onLine) {
    const facts = messageFacts(a, biz, tone, today, false);
    const red = redact(facts, [{ name: a.customer, tag: 'CLIENTE' }, { name: biz.name, tag: 'NEGOCIO' }]);
    const prompt = `${red.text}\n\n${MESSAGE_RULES}\nUsa [CLIENTE] para el nombre del cliente y [NEGOCIO] para el negocio, tal cual.`;
    const map = { '[CLIENTE]': firstNameOf(a.customer), '[NEGOCIO]': biz.name || 'nuestro negocio', ...red.map };
    map['[CLIENTE]'] = firstNameOf(a.customer);
    try {
      const meta = (deep) => ({
        feature: 'draft_message', redacted: 2 + red.count, personal: false,
        reason: (complex ? L('Complex case (dispute or broken promises): cloud Gemini on anonymized facts', 'Caso complejo (disputa o promesas incumplidas): Gemini en la nube con datos anonimizados')
          : dev !== 'available' ? L('No Gemini Nano: cloud Gemini on anonymized facts', 'Sin Gemini Nano: Gemini en la nube con datos anonimizados') : L('Cloud mode chosen', 'Modo nube elegido')) + (complex && !deep ? ` (${L('retry with', 'reintento con')} ${settings.cloudModel})` : ''),
        steps: () => [L('Customer facts', 'Datos del cliente'), L('Anonymize on device', 'Anonimizar en el equipo'), `${L('Cloud Gemini', 'Gemini nube')} (${deep ? settings.deepModel : settings.cloudModel})`, L('Restore names on device', 'Restaurar nombres en el equipo'), L('Local check', 'Revisión local'), L('Owner approval', 'Aprobación del dueño')],
        preview: prompt,
      });
      let r;
      try {
        r = await run(InferenceMode.ONLY_IN_CLOUD, 'message', [prompt], meta(complex), { deep: complex });
      } catch (e) {
        if (!complex) throw e;
        // The larger model can be busy ("high demand"): retry once on the lighter cloud model.
        trace.push({ code: 'deep_busy' });
        r = await run(InferenceMode.ONLY_IN_CLOUD, 'message', [prompt], meta(false), { deep: false });
      }
      trace.push({ code: 'cloud_done', ms: r.ms, redacted: 2 + red.count });
      return finish(restore(r.res.text(), map), 'in_cloud');
    } catch (e) {
      trace.push({ code: 'cloud_failed' });
      failLog('draft_message', L('Cloud Gemini failed', 'Gemini en la nube falló'), e);
    }
  }
  ruleLog('draft_message', mode === 'private' ? L('Private mode without Nano: local template', 'Modo privado sin Nano: plantilla local') : L('No AI available: local template', 'Sin IA disponible: plantilla local'), [L('Customer facts', 'Datos del cliente'), L('Local template', 'Plantilla local'), L('Owner approval', 'Aprobación del dueño')]);
  return { text: templateMessage(a, biz, tone, today), source: 'template', complex, guard: { ok: true, problems: [] }, trace };
}
const firstNameOf = (c) => String(c || '').trim().split(/\s+/)[0] || c;

// ---------- 3. Understand a customer reply ----------

function replyPrompt(text, a, names) {
  return [
    'Eres CobroFlow. Un cliente respondió a un recordatorio de pago. Clasifica su intención.',
    `Saldo del cliente: ${money(balance(a))}.`,
    'Intenciones: promise_to_pay (promete pagar en una fecha), claims_paid (dice que ya pagó / manda comprobante), partial_payment (ofrece abonar una parte),',
    'dispute (dice que no debe o que la factura está mal), hardship (no puede pagar ahora), ask_info (pide factura, estado de cuenta o datos),',
    'opt_out (pide no recibir mensajes), refuse (se niega a pagar), other.',
    'date_phrase: copia EXACTAMENTE las palabras que dicen cuándo EL CLIENTE PAGARÁ (ej. "el viernes"), no cuándo le pagan a él; "" si no hay.',
    'summary: di cuándo pagará el cliente (ej. "pagará el viernes, cuando le paguen"), sin inventar fechas.',
    'amount_text: copia el monto que menciona, o "".',
    `summary: una frase corta en ${lang === 'es' ? 'español' : 'inglés (English)'}. confidence: tu probabilidad honesta de 0 a 1.`,
    `Mensaje del cliente${names ? '' : ' (datos personales reemplazados)'}: """${text}"""`,
  ].join('\n');
}

/**
 * Returns { intent, intents, date, datePhrase, amount, summary, mood, next, source, agree, trace }.
 * The date is computed by rules from the customer's own words; the model never makes it up.
 */
export async function understandReply(text, a, biz = {}, { mode = 'smart', today = todayIso() } = {}) {
  const trace = [];
  const msg = String(text || '').trim().slice(0, 3000);
  const rules = ruleIntents(msg);
  const steps = (src) => src === 'on_device'
    ? [L('Customer reply', 'Respuesta del cliente'), 'Gemini Nano', L('Rules: date and amount', 'Reglas: fecha y monto'), L('Next step', 'Siguiente paso'), 'Firestore']
    : [L('Customer reply', 'Respuesta del cliente'), L('Anonymize on device', 'Anonimizar en el equipo'), `${L('Cloud Gemini', 'Gemini nube')} (${settings.cloudModel})`, L('Rules: date and amount', 'Reglas: fecha y monto'), L('Next step', 'Siguiente paso')];
  let d = null;
  let source = null;
  const dev = mode === 'cloud' ? 'skipped' : await deviceStatus(false);
  const long = msg.length > settings.maxDeviceChars;
  if (dev === 'available' && !(mode === 'smart' && long)) {
    try {
      const r = await run(InferenceMode.ONLY_ON_DEVICE, 'reply', [replyPrompt(msg, a, true)], { feature: 'understand_reply', reason: L('Reply read on this device', 'Respuesta leída en el equipo'), steps });
      d = parseJson(r.res.text());
      source = 'on_device';
      trace.push({ code: 'device_done', ms: r.ms, confidence: d.confidence });
    } catch (e) {
      trace.push({ code: 'device_failed' });
      failLog('understand_reply', L('Gemini Nano failed', 'Gemini Nano falló'), e);
    }
  } else if (long) trace.push({ code: 'long_message', chars: msg.length });
  else if (mode !== 'cloud') trace.push({ code: 'device_missing', status: dev });

  const agrees = (x) => x && (rules.length === 0 ? x.confidence >= 0.8 : rules.includes(x.intent));
  const unsure = d && (Number(d.confidence) < settings.replyConfidenceFloor || !agrees(d) || (d.other_intents || []).length > 1);
  if (unsure) trace.push({ code: !agrees(d) ? 'rules_disagree' : 'low_confidence', rules, model: d.intent });
  if ((!d || unsure) && mode !== 'private' && navigator.onLine) {
    const red = redact(msg, [{ name: a.customer, tag: 'CLIENTE' }, { name: biz.name, tag: 'NEGOCIO' }, { name: biz.owner, tag: 'DUENO' }]);
    const prompt = replyPrompt(red.text, a, false);
    try {
      const r = await run(InferenceMode.ONLY_IN_CLOUD, 'reply', [prompt], {
        feature: 'understand_reply', redacted: red.count, personal: false,
        reason: !d ? (long ? L('Long message: cloud Gemini, anonymized', 'Mensaje largo: Gemini en la nube, anonimizado') : L('No Gemini Nano: cloud Gemini, anonymized', 'Sin Gemini Nano: Gemini en la nube, anonimizado'))
          : L('Nano was unsure or disagreed with the rules: anonymized cloud second opinion', 'Nano dudó o no coincidió con las reglas: segunda opinión en la nube, anonimizada'),
        steps, preview: prompt,
      });
      d = parseJson(r.res.text());
      source = 'in_cloud';
      trace.push({ code: 'cloud_done', ms: r.ms, redacted: red.count });
    } catch (e) {
      trace.push({ code: 'cloud_failed' });
      failLog('understand_reply', L('Cloud Gemini failed', 'Gemini en la nube falló'), e);
    }
  }
  if (!d) {
    // No model at all: the rules still classify.
    ruleLog('understand_reply', L('No AI available: rule classification', 'Sin IA disponible: clasificación por reglas'), [L('Customer reply', 'Respuesta del cliente'), L('Local rules', 'Reglas locales'), L('Next step', 'Siguiente paso')]);
    d = { intent: rules[0] || 'other', other_intents: rules.slice(1), summary: '', confidence: rules.length ? 0.6 : 0.2 };
    source = 'rules';
  }
  const intent = INTENTS.includes(d.intent) ? d.intent : 'other';
  const intents = [...new Set([intent, ...(d.other_intents || []), ...rules])].filter((x) => INTENTS.includes(x));
  // The rules read the whole message first: they know "mañana me pagan… el viernes te transfiero" means Friday.
  // The model's phrase is only a fallback for wording the rules do not cover.
  const when = parsePromiseDate(msg, today) || parsePromiseDate(d.date_phrase || '', today);
  const amounts = findAmounts(d.amount_text || '').concat(findAmounts(msg));
  const amount = amounts.find((n) => n <= balance(a) * 1.05) ?? null;
  const next = nextStep(intent, when?.date || null, today);
  return {
    intent, intents, date: ['promise_to_pay', 'partial_payment', 'hardship'].includes(intent) ? when?.date || null : null,
    datePhrase: when?.phrase || d.date_phrase || '', amount, summary: String(d.summary || '').slice(0, 200), mood: d.mood || 'calm',
    confidence: Number(d.confidence) || 0, next, source, agree: rules.length === 0 || rules.includes(intent), rules, trace,
  };
}

// ---------- 4. Payment verification ----------

const RECEIPT_PROMPT = [
  'Eres CobroFlow. Esta imagen debería ser un comprobante de transferencia o depósito bancario de la República Dominicana.',
  'Extrae tal cual: amount (monto), currency, date (fecha de la transacción), reference (número de referencia/confirmación),',
  'bank (banco), beneficiary (a quién se pagó / cuenta destino titular), sender (quién pagó), status (ej. "Completada", "En proceso").',
  'looks_edited: true solo si ves señales claras de edición (números con otra fuente, desalineados, recortes raros).',
  'is_receipt: false si no es un comprobante. No inventes datos: deja "" lo que no se vea. confidence de 0 a 1.',
].join('\n');

/**
 * Reads a receipt image, then rules.js checks it against the open invoices.
 * Returns { read, check, source, trace }. Nothing is marked as paid here.
 */
export async function readReceipt(photo, ctx, { mode = 'smart', askConsent } = {}) {
  const trace = [];
  const parts = [RECEIPT_PROMPT, { inlineData: { mimeType: photo.mimeType, data: photo.base64 } }];
  const steps = (src) => [L('Receipt', 'Comprobante'), src === 'on_device' ? L('Gemini Nano (this device)', 'Gemini Nano (este equipo)') : `${L('Cloud Gemini', 'Gemini nube')} (${settings.cloudModel})`, L('Fields extracted', 'Datos extraídos'), L('Rules: amount, date, reference, payee', 'Reglas: monto, fecha, referencia, beneficiario'), L('Owner review', 'Revisión del dueño')];
  if (photo.editor) trace.push({ code: 'editor_metadata', editor: photo.editor });
  let first = null;
  const dev = mode === 'cloud' ? 'skipped' : await deviceStatus(true);
  if (dev === 'available') {
    try {
      const r = await run(InferenceMode.ONLY_ON_DEVICE, 'receipt', parts, { feature: 'verify_receipt', reason: L('Receipt read on this device', 'Comprobante leído en el equipo'), steps });
      const d = parseJson(r.res.text());
      first = { d, check: verifyReceipt({ ...d, editor_software: photo.editor }, ctx), ms: r.ms };
      trace.push({ code: 'device_done', ms: r.ms });
    } catch (e) {
      trace.push({ code: 'device_failed' });
      failLog('verify_receipt', L('Gemini Nano could not read the receipt', 'Gemini Nano no pudo leer el comprobante'), e);
    }
  } else if (mode !== 'cloud') trace.push({ code: 'device_missing', status: dev });

  const missing = first && first.check.flags.some((f) => ['no_amount', 'no_date', 'no_reference'].includes(f.code));
  if (first && !missing && first.d.is_receipt !== false) return { read: first.d, check: first.check, source: 'on_device', trace };
  if (missing) trace.push({ code: 'fields_missing' });
  const stop = (code) => { trace.push({ code }); return { read: first?.d || null, check: first?.check || null, source: first ? 'on_device' : null, trace }; };
  if (mode === 'private') return stop('private_mode');
  if (!navigator.onLine) return stop('offline');
  if (!settings.cloudImages) return stop('cloud_images_off');
  if (!(await askConsent?.(first ? 'second_read' : mode === 'cloud' ? 'cloud_mode' : 'no_device', 'receipt'))) return stop('consent_no');
  trace.push({ code: 'consent_yes' });
  const r = await run(InferenceMode.ONLY_IN_CLOUD, 'receipt', parts, {
    feature: 'verify_receipt', personal: true,
    reason: first ? L('Local read missed fields: cloud second read (with consent)', 'Faltaban datos en la lectura local: segunda lectura en la nube (con permiso)') : L('No Gemini Nano: cloud read with consent', 'Sin Gemini Nano: lectura en la nube con permiso'),
    steps, preview: `${RECEIPT_PROMPT}\n[imagen re-codificada sin EXIF, ${Math.round(photo.bytes / 1024)} KB]`,
  });
  const d = parseJson(r.res.text());
  trace.push({ code: 'cloud_done', ms: r.ms });
  return { read: d, check: verifyReceipt({ ...d, editor_software: photo.editor }, ctx), source: 'in_cloud', trace, deviceRead: first?.d };
}
