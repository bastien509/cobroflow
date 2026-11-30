// Firestore data for one business: /biz/{uid} with accounts, payments and the AI log.
// Firestore's offline cache keeps everything usable without signal; writes sync later.
import {
  collection, doc, onSnapshot, setDoc, addDoc, updateDoc, deleteDoc, writeBatch, getDocs, serverTimestamp, arrayUnion,
} from 'firebase/firestore';
import { db } from './firebase.js';
import { addDays, todayIso } from './rules.js';
import { L } from './i18n.js';

let uid = null;
export const state = { biz: {}, accounts: [], payments: [], ready: false };
const subs = new Set();
const emit = () => subs.forEach((fn) => fn(state));
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

const bizRef = () => doc(db, 'biz', uid);
const col = (name) => collection(db, 'biz', uid, name);

export function start(userId) {
  uid = userId;
  let pending = 3;
  const done = () => { if (--pending === 0) { state.ready = true; } emit(); };
  let a = false; let b = false; let c = false;
  onSnapshot(bizRef(), (s) => { state.biz = s.exists() ? s.data() : {}; if (!a) { a = true; done(); } else emit(); });
  onSnapshot(col('accounts'), (s) => {
    state.accounts = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!b) { b = true; done(); } else emit();
  });
  onSnapshot(col('payments'), (s) => {
    state.payments = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!c) { c = true; done(); } else emit();
  });
}

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export async function saveBiz(patch) {
  await setDoc(bizRef(), clean({ ...patch, updatedAt: serverTimestamp() }), { merge: true });
}

const ACCOUNT_KEYS = ['customer', 'phone', 'invoice', 'amount', 'paid', 'issued', 'due', 'status', 'promise', 'promisesBroken', 'disputed', 'optOut', 'lastContact', 'contacts', 'notes', 'source', 'history'];
const pick = (o) => clean(Object.fromEntries(ACCOUNT_KEYS.filter((k) => k in o).map((k) => [k, o[k] ?? null])));

export async function addAccounts(list, source) {
  for (let i = 0; i < list.length; i += 400) {
    const batch = writeBatch(db);
    for (const a of list.slice(i, i + 400)) {
      batch.set(doc(col('accounts')), {
        ...pick({ paid: 0, promisesBroken: 0, contacts: 0, disputed: false, optOut: false, ...a }),
        source, history: [{ kind: 'import', at: todayIso(), source }, ...(a.history || [])].slice(-60), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}

export async function updateAccount(id, patch, event) {
  const data = { ...pick(patch), updatedAt: serverTimestamp() };
  if (event) data.history = arrayUnion({ at: todayIso(), ...event });
  await updateDoc(doc(col('accounts'), id), data);
}

export const removeAccount = (id) => deleteDoc(doc(col('accounts'), id));

export async function addPayment(p) {
  return addDoc(col('payments'), clean({ ...p, createdAt: serverTimestamp() }));
}

export async function logAi(e) {
  if (!uid) return;
  try {
    await addDoc(col('ai_log'), {
      feature: e.feature, source: e.source, mode: e.mode, model: String(e.model).slice(0, 40), ms: e.ms || 0, bytesOut: e.bytesOut || 0,
      redacted: e.redacted || 0, reason: String(e.reason || '').slice(0, 200), at: serverTimestamp(), platform: 'web',
    });
  } catch { /* the log never blocks the app */ }
}

export async function wipe() {
  for (const name of ['accounts', 'payments']) {
    const s = await getDocs(col(name));
    for (let i = 0; i < s.docs.length; i += 400) {
      const batch = writeBatch(db);
      s.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
}

/**
 * Synthetic demo data: a construction-materials distributor in Santiago de los Caballeros.
 * Every name, phone and invoice is invented. Dates are relative to today so the demo never goes stale.
 */
export async function seedDemo() {
  const t = todayIso();
  const d = (n) => addDays(t, n);
  await saveBiz({ name: 'Materiales Cibao SRL', owner: 'Rafael Peña', bank: 'Banreservas cta. corriente a nombre de Materiales Cibao SRL', tone: 'amable', createdAt: serverTimestamp() });
  const accounts = [
    { customer: 'Pedro Construcción', phone: '8095550111', invoice: 'F-2041', amount: 85000, issued: d(-50), due: d(-20), contacts: 2, history: [{ kind: 'message', at: d(-12) }, { kind: 'message', at: d(-6) }] },
    { customer: 'Carlos Trading', phone: '8295550122', invoice: 'F-2055', amount: 45000, issued: d(-45), due: d(-15), contacts: 1, lastContact: d(-5), history: [{ kind: 'message', at: d(-5) }] },
    { customer: 'Maria Supplies', phone: '8495550133', invoice: 'F-2060', amount: 12500, issued: d(-40), due: d(-10), contacts: 1, lastContact: d(-2), promise: { date: d(3), phrase: 'el jueves', at: d(-2) }, history: [{ kind: 'message', at: d(-3) }, { kind: 'reply', at: d(-2), intent: 'promise_to_pay', summary: L('Promises to pay on Thursday', 'Promete pagar el jueves') }] },
    { customer: 'Luis Electronics', phone: '8095550144', invoice: 'F-2063', amount: 23000, paid: 8000, issued: d(-35), due: d(-5), contacts: 1, lastContact: d(-8), history: [{ kind: 'payment', at: d(-8), amount: 8000 }] },
    { customer: 'Ferretería Don Bosco', phone: '8295550155', invoice: 'F-1990', amount: 132000, paid: 32000, issued: d(-110), due: d(-80), contacts: 4, promisesBroken: 2, lastContact: d(-9), history: [{ kind: 'reply', at: d(-20), intent: 'promise_to_pay', summary: L('Promised to pay on Friday', 'Prometió pagar el viernes') }, { kind: 'reply', at: d(-9), intent: 'hardship', summary: L('Says business is slow', 'Dice que el negocio está flojo') }] },
    { customer: 'Constructora Yaque', phone: '8095550166', invoice: 'F-2012', amount: 156000, issued: d(-75), due: d(-45), contacts: 3, disputed: true, lastContact: d(-4), history: [{ kind: 'reply', at: d(-4), intent: 'dispute', summary: L('Says they were billed for 20 extra bags of cement', 'Dice que le facturaron 20 sacos de cemento de más') }] },
    { customer: 'Inversiones Gómez', phone: '8495550177', invoice: 'F-2070', amount: 67500, issued: d(-28), due: d(-3), contacts: 0 },
    { customer: 'Colmado La Esquina', phone: '8095550188', invoice: 'F-2072', amount: 8900, issued: d(-25), due: d(-1), contacts: 0 },
    { customer: 'Talleres Rodríguez', phone: '8295550199', invoice: 'F-2066', amount: 41000, issued: d(-33), due: d(-8), contacts: 1, lastContact: d(-1), promise: { date: d(-1), phrase: 'ayer', at: d(-4) }, history: [{ kind: 'reply', at: d(-4), intent: 'promise_to_pay', summary: L('Promised to pay on Sunday', 'Prometió pagar el domingo') }] },
    { customer: 'Ana Martínez Diseño', phone: '8095550200', invoice: 'F-2075', amount: 18500, issued: d(-27), due: d(2), contacts: 0 },
    { customer: 'Repuestos El Cibao', phone: '8495550211', invoice: 'F-1975', amount: 98000, issued: d(-130), due: d(-100), contacts: 5, optOut: true, history: [{ kind: 'reply', at: d(-30), intent: 'opt_out', summary: L('Asked not to be messaged; prefers a call', 'Pidió que no le escriban; prefiere llamada') }] },
    { customer: 'Hotel Gurabo', phone: '8095550222', invoice: 'F-2080', amount: 74000, issued: d(-10), due: d(20), contacts: 0 },
    { customer: 'Eventos Tamboril', phone: '8295550233', invoice: 'F-2068', amount: 35600, issued: d(-31), due: d(-6), contacts: 1, lastContact: d(-6) },
    { customer: 'Plaza Bella Vista', phone: '8095550244', invoice: 'F-2079', amount: 52000, issued: d(-14), due: d(16), contacts: 0 },
  ];
  await addAccounts(accounts, 'demo');
  // Confirmed payments in the last weeks (for the recovery chart). References are invented.
  const pays = [
    { amount: 25000, date: d(-2), reference: 'BR90455120', bank: 'Banreservas' },
    { amount: 32000, date: d(-9), reference: 'POP7781203', bank: 'Banco Popular' },
    { amount: 8000, date: d(-8), reference: 'BHD5521098', bank: 'BHD' },
    { amount: 18000, date: d(-15), reference: 'BR90341177', bank: 'Banreservas' },
    { amount: 26000, date: d(-21), reference: 'APAP661204', bank: 'APAP' },
    { amount: 16000, date: d(-29), reference: 'POP7712004', bank: 'Banco Popular' },
  ];
  for (const p of pays) await addPayment({ ...p, verdict: 'match', confirmed: true, flags: [], source: 'demo' });
}
