// UI language. English by default (judges, visitors); Spanish for Dominican owners, one tap away.
// Reminders sent to customers stay in Spanish either way: they are written for Dominican customers.
const KEY = 'cobroflow-lang';
function initial() {
  const q = new URLSearchParams(globalThis.location?.search || '').get('lang');
  if (q === 'es' || q === 'en') return q;
  try { const s = localStorage.getItem(KEY); if (s === 'es' || s === 'en') return s; } catch { /* default */ }
  return 'en';
}
export let lang = initial();
export function setLang(l) {
  lang = l === 'es' ? 'es' : 'en';
  try { localStorage.setItem(KEY, lang); } catch { /* not kept */ }
  document.documentElement.lang = lang;
}
/** L('English', 'Español') → the text in the current language. */
export const L = (en, es) => (lang === 'es' ? es : en);

const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
};
const parse = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])] : null; };
export function date(s, withYear = false) {
  const p = parse(s);
  if (!p) return '—';
  return lang === 'es' ? `${p[2]} de ${MONTHS.es[p[1]]}${withYear ? ` de ${p[0]}` : ''}` : `${MONTHS.en[p[1]]} ${p[2]}${withYear ? `, ${p[0]}` : ''}`;
}
export function dateShort(s) {
  const p = parse(s);
  if (!p) return '—';
  return lang === 'es' ? `${p[2]} ${MONTHS.es[p[1]].slice(0, 3)}` : `${MONTHS.en[p[1]].slice(0, 3)} ${p[2]}`;
}

const pick = (en, es) => () => (lang === 'es' ? es : en);
export const STATUS = pick(
  { paid: 'Paid', disputed: 'Disputed', promised: 'Promised to pay', broken: 'Promise missed', partial: 'Partly paid', overdue: 'Overdue', due_soon: 'Due soon', current: 'Current' },
  { paid: 'Pagado', disputed: 'En disputa', promised: 'Prometió pagar', broken: 'Promesa vencida', partial: 'Pago parcial', overdue: 'Vencido', due_soon: 'Vence pronto', current: 'Al día' },
);
export const REASON = pick(
  { paid: 'Paid', very_late: 'Over 60 days late', late: 'Late', promise_missed: 'Missed a promise', broke_before: 'Broke promises before', promise_today: 'Promised to pay today',
    no_answer: 'Not answering', paying_in_parts: 'Paying in parts', due_soon: 'Due in 3 days or less', big_balance: 'Large balance', disputed: 'Open dispute: clear it up first',
    promise_open: 'Has an open promise', opt_out: 'Asked for no messages: call or visit', contacted_recently: 'Contacted recently' },
  { paid: 'Pagado', very_late: 'Más de 60 días vencido', late: 'Atrasado', promise_missed: 'No cumplió la promesa', broke_before: 'Ya incumplió antes', promise_today: 'Prometió pagar hoy',
    no_answer: 'No responde', paying_in_parts: 'Está abonando', due_soon: 'Vence en 3 días o menos', big_balance: 'Saldo grande', disputed: 'Disputa abierta: aclarar antes de cobrar',
    promise_open: 'Tiene promesa vigente', opt_out: 'Pidió no recibir mensajes: llamar o visitar', contacted_recently: 'Contactado hace poco' },
);
export const ACTION = pick(
  { remind: 'Send reminder', friendly: 'Friendly reminder', resolve: 'Resolve dispute', wait: 'Wait', call: 'Call', none: 'Nothing today' },
  { remind: 'Enviar recordatorio', friendly: 'Recordatorio amable', resolve: 'Aclarar disputa', wait: 'Esperar', call: 'Llamar', none: 'Nada hoy' },
);
export const INTENT = pick(
  { promise_to_pay: 'Promises to pay', claims_paid: 'Says they already paid', partial_payment: 'Offers a partial payment', dispute: 'Disputes the invoice', hardship: 'Hard time paying',
    ask_info: 'Asks for information', opt_out: 'Asks for no more messages', refuse: 'Refuses to pay', other: 'Other' },
  { promise_to_pay: 'Promete pagar', claims_paid: 'Dice que ya pagó', partial_payment: 'Ofrece pago parcial', dispute: 'Disputa la factura', hardship: 'Dificultad para pagar',
    ask_info: 'Pide información', opt_out: 'Pide no recibir mensajes', refuse: 'Se niega a pagar', other: 'Otro' },
);
export const NEXT = pick(
  { follow_up: 'Record the promise and follow up', plan: 'Agree on installments and record the first', ask_receipt: 'Ask for the receipt and verify it (do not mark paid yet)',
    resolve: 'Pause collection and review the invoice with the customer', offer_plan: 'Offer a payment plan', send_info: 'Send the invoice or statement',
    stop: 'Stop sending messages (respect the opt-out)', escalate: 'Owner review: call or visit', review: 'Read and decide' },
  { follow_up: 'Registrar promesa y dar seguimiento', plan: 'Acordar abonos y registrar el primero', ask_receipt: 'Pedir y verificar el comprobante (no marcar pagado aún)',
    resolve: 'Pausar cobro y revisar la factura con el cliente', offer_plan: 'Ofrecer un plan de pagos', send_info: 'Enviar factura o estado de cuenta',
    stop: 'Dejar de enviar mensajes (respetar baja)', escalate: 'Revisión del dueño: llamar o visitar', review: 'Leer y decidir' },
);
export const FLAG = pick(
  { no_amount: 'Amount not visible', no_date: 'Date not visible', future_date: 'Date is in the future', old_date: 'Transfer is over 30 days old', no_reference: 'No reference number',
    odd_reference: 'Unusual reference format', duplicate_reference: 'This reference was already used for another payment', not_completed: 'Transfer is not shown as completed',
    beneficiary_mismatch: 'Paid to someone other than your business', unknown_bank: 'Unknown bank', looks_edited: 'Image looks edited', other_currency: 'Currency is not pesos',
    more_than_owed: 'More than the amount owed', partial_amount: 'Partial payment', sender_differs: 'Sender is not the customer', before_invoice: 'Dated before the invoice',
    no_matching_invoice: 'Does not match any open invoice', editor_metadata: 'The image went through a photo editor' },
  { no_amount: 'No se ve el monto', no_date: 'No se ve la fecha', future_date: 'La fecha es futura', old_date: 'Transferencia de hace más de 30 días', no_reference: 'Sin número de referencia',
    odd_reference: 'Referencia con formato raro', duplicate_reference: 'Esta referencia ya se usó en otro pago', not_completed: 'La transferencia no aparece como completada',
    beneficiary_mismatch: 'El beneficiario no es tu negocio', unknown_bank: 'Banco no reconocido', looks_edited: 'La imagen parece editada', other_currency: 'Moneda distinta a pesos',
    more_than_owed: 'Monto mayor que lo adeudado', partial_amount: 'Pago parcial', sender_differs: 'El remitente no es el cliente', before_invoice: 'Pago fechado antes de la factura',
    no_matching_invoice: 'No coincide con ninguna factura abierta', editor_metadata: 'La imagen pasó por un editor de fotos' },
);
export const VERDICT = pick({ match: 'Matches', review: 'Review', suspicious: 'Suspicious' }, { match: 'Coincide', review: 'Revisar', suspicious: 'Sospechoso' });
export const TONE = pick({ amable: 'friendly', firme: 'firm', final: 'final notice' }, { amable: 'amable', firme: 'firme', final: 'final' });
