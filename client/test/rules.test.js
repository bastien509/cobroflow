import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePromiseDate, parseMoney, findAmounts, parseCellDate, statusOf, priority, todayList, metrics, redact, restore,
  ruleIntents, verifyReceipt, guardMessage, templateMessage, waLink, parseCsv, guessColumns, rowsToAccounts, checkLedger,
  canMessage, balance,
} from '../src/rules.js';

const TODAY = '2026-11-30'; // a Monday

test('promise dates in Dominican Spanish resolve to real calendar days', () => {
  assert.equal(parsePromiseDate('Estoy esperando que me paguen mañana. El viernes te transfiero.', TODAY).date, '2026-12-04');
  assert.equal(parsePromiseDate('mañana te deposito', TODAY).date, '2026-12-01');
  assert.equal(parsePromiseDate('pasado mañana sin falta', TODAY).date, '2026-12-02');
  assert.equal(parsePromiseDate('te pago el 15 de diciembre', TODAY).date, '2026-12-15');
  assert.equal(parsePromiseDate('en 3 días te saldo', TODAY).date, '2026-12-03');
  assert.equal(parsePromiseDate('a fin de mes', TODAY).date, '2026-11-30');
  assert.equal(parsePromiseDate('el lunes', TODAY).date, '2026-12-07', 'said on a Monday → next Monday');
  assert.equal(parsePromiseDate('para la quincena', '2026-12-03').date, '2026-12-15');
  assert.equal(parsePromiseDate('te pago el 5', TODAY).date, '2026-12-05');
  assert.equal(parsePromiseDate('ok gracias', TODAY), null);
});

test('money in every way people write it', () => {
  assert.equal(parseMoney('RD$45,000.00'), 45000);
  assert.equal(parseMoney('45.000,50'), 45000.5);
  assert.equal(parseMoney('45 mil'), 45000);
  assert.equal(parseMoney('1.5 millones'), 1500000);
  assert.equal(parseMoney('12,500'), 12500);
  assert.equal(parseMoney('85000'), 85000);
  assert.equal(parseMoney('abc'), null);
  assert.deepEqual(findAmounts('te mando 20 mil hoy y RD$25,000 el viernes 15/12'), [20000, 25000]);
});

test('spreadsheet dates, day first', () => {
  assert.equal(parseCellDate('15/11/2026', TODAY), '2026-11-15');
  assert.equal(parseCellDate('2026-11-10', TODAY), '2026-11-10');
  assert.equal(parseCellDate('20-nov', TODAY), '2026-11-20');
  assert.equal(parseCellDate('15 de noviembre de 2026', TODAY), '2026-11-15');
  assert.equal(parseCellDate(46341, TODAY), '2026-11-15');
  assert.equal(parseCellDate('31/02/2026', TODAY), null);
  assert.equal(parseCellDate('29/11/2026 10:41 a. m.', TODAY), '2026-11-29');
  assert.equal(parseCellDate('2026-11-29T10:41:00', TODAY), '2026-11-29');
  assert.equal(parseCellDate('29 nov 2026, 10:41', TODAY), '2026-11-29');
});

const acc = (o) => ({ id: o.id || o.customer, customer: 'X', amount: 1000, paid: 0, due: '2026-11-15', ...o });

test('status: paid, promised, broken promise, partial, overdue, due soon', () => {
  assert.equal(statusOf(acc({ paid: 1000 }), TODAY), 'paid');
  assert.equal(statusOf(acc({ promise: { date: '2026-12-04' } }), TODAY), 'promised');
  assert.equal(statusOf(acc({ promise: { date: '2026-11-27' } }), TODAY), 'broken');
  assert.equal(statusOf(acc({ paid: 300 }), TODAY), 'partial');
  assert.equal(statusOf(acc({}), TODAY), 'overdue');
  assert.equal(statusOf(acc({ due: '2026-12-02' }), TODAY), 'due_soon');
  assert.equal(statusOf(acc({ due: '2026-12-20' }), TODAY), 'current');
  assert.equal(statusOf(acc({ disputed: true }), TODAY), 'disputed');
});

test('priority: big, late, broken promises first; open promises wait; disputes get resolved, not chased', () => {
  const now = new Date(2026, 10, 30, 10, 0);
  const pedro = acc({ customer: 'Pedro Construcción', amount: 85000, due: '2026-11-10', contacts: 2 });
  const maria = acc({ customer: 'Maria Supplies', amount: 12500, due: '2026-11-20', promise: { date: '2026-12-04' } });
  const luis = acc({ customer: 'Luis Electronics', amount: 23000, paid: 8000, due: '2026-11-25' });
  const ana = acc({ customer: 'Ana Ferretería', amount: 40000, due: '2026-11-01', disputed: true });
  const list = todayList([pedro, maria, luis, ana], { now }, TODAY);
  assert.equal(list[0].a.customer, 'Pedro Construcción');
  assert.ok(!list.some((x) => x.a.customer === 'Maria Supplies'), 'open promise is not chased');
  assert.equal(list.find((x) => x.a.customer === 'Ana Ferretería').p.action, 'resolve');
  assert.ok(priority(pedro, { maxBalance: 85000, now }, TODAY).reasons.includes('no_answer'));
});

test('contact policy: quiet hours, cool-down and opt-out are respected', () => {
  assert.equal(canMessage(acc({ optOut: true }), new Date(2026, 10, 30, 10)).why, 'opt_out');
  assert.equal(canMessage(acc({}), new Date(2026, 10, 30, 21)).why, 'quiet_hours');
  assert.equal(canMessage(acc({ lastContact: '2026-11-29' }), new Date(2026, 10, 30, 10)).why, 'cooldown');
  assert.equal(canMessage(acc({ lastContact: '2026-11-29', promise: { date: '2026-11-30' } }), new Date(2026, 10, 30, 10)).ok, true);
});

test('redaction removes names, phones, cédulas and accounts, keeps amounts; restore puts them back', () => {
  const src = 'Carlos Trading (Carlos Pérez, 809-555-1234, cédula 001-1234567-8) debe RD$45,000. Cuenta 9600123456.';
  const r = redact(src, [{ name: 'Carlos Trading', tag: 'CLIENTE' }, { name: 'Carlos Pérez', tag: 'CONTACTO' }]);
  assert.ok(!/Carlos|809|001-1234567|9600123456/.test(r.text), r.text);
  assert.ok(r.text.includes('RD$45,000'));
  assert.ok(r.count >= 4);
  assert.equal(restore(r.text, r.map), src);
});

test('reply intents from rules', () => {
  assert.ok(ruleIntents('Estoy esperando que me paguen mañana. El viernes te transfiero.').includes('promise_to_pay'));
  assert.equal(ruleIntents('Ya hice la transferencia. Te mando el comprobante.')[0], 'claims_paid');
  assert.equal(ruleIntents('Esa factura está mal, me están cobrando de más')[0], 'dispute');
  assert.equal(ruleIntents('NO')[0], 'opt_out');
  assert.ok(ruleIntents('puedo darte la mitad ahora y la otra parte el 15').includes('partial_payment'));
});

test('receipt verification: exact match, partial, duplicate reference, future date, wrong beneficiary', () => {
  const accounts = [acc({ id: 'c', customer: 'Carlos Trading', amount: 45000, issued: '2026-10-15' }), acc({ id: 'l', customer: 'Luis Electronics', amount: 23000, paid: 8000 })];
  const payments = [{ reference: 'BR77120934', amount: 5000, confirmed: true }];
  const biz = { name: 'Materiales Cibao SRL' };
  const ok = verifyReceipt({ amount: 'RD$45,000.00', date: '28/11/2026', reference: 'BHD-9081123', beneficiary: 'Materiales Cibao', bank: 'BHD', status: 'Completada' }, { accounts, payments, business: biz, today: TODAY });
  assert.equal(ok.verdict, 'match');
  assert.equal(ok.account.id, 'c');
  assert.equal(ok.kind, 'exact');
  const part = verifyReceipt({ amount: '10,000', date: '2026-11-29', reference: 'POP55512345', sender: 'Luis Electronics' }, { accounts, payments, business: biz, today: TODAY });
  assert.equal(part.kind, 'partial');
  assert.equal(part.verdict, 'review');
  const dup = verifyReceipt({ amount: '45000', date: '2026-11-29', reference: 'BR77120934' }, { accounts, payments, business: biz, today: TODAY });
  assert.equal(dup.verdict, 'suspicious');
  assert.ok(dup.flags.some((f) => f.code === 'duplicate_reference'));
  const fut = verifyReceipt({ amount: '45000', date: '2026-12-05', reference: 'X1234567' }, { accounts, payments, business: biz, today: TODAY });
  assert.ok(fut.flags.some((f) => f.code === 'future_date'));
  const ben = verifyReceipt({ amount: '45000', date: '2026-11-29', reference: 'X1234567', beneficiary: 'Juan Gómez' }, { accounts, payments, business: biz, today: TODAY });
  assert.ok(ben.flags.some((f) => f.code === 'beneficiary_mismatch'));
});

test('message guard: exact balance, no threats, opt-out line always present', () => {
  const a = acc({ customer: 'Carlos Trading', amount: 45000 });
  assert.equal(guardMessage('Hola Carlos, tu saldo es RD$45,000. ¿Puedes pagar esta semana?', a).ok, true);
  assert.ok(guardMessage('Hola Carlos, tu saldo es RD$45,000.', a).text.includes('responde NO'));
  assert.ok(guardMessage('Hola Carlos, debes RD$54,000.', a).problems.includes('wrong_amount'));
  assert.ok(guardMessage('Hola Carlos, paga RD$45,000 o llamamos a tu abogado', a).problems.includes('threat'));
  const t = templateMessage(a, { name: 'Materiales Cibao' }, 'amable', TODAY);
  assert.equal(guardMessage(t, a).ok, true);
});

test('WhatsApp link adds +1 for Dominican numbers', () => {
  assert.ok(waLink('809-555-1234', 'hola').startsWith('https://wa.me/18095551234?text=hola'));
});

test('CSV import: semicolons, quotes, column guessing, totals skipped, balance-only sheets', () => {
  const csv = 'Cliente;Factura;Monto;Abonado;Vencimiento;Teléfono\n"Carlos Trading";F-1001;"45.000,00";0;15/11/2026;809-555-1234\nMaria Supplies;F-1002;12500;0;20/11/2026;\nTOTAL;;57500;;;\n';
  const rows = parseCsv(csv);
  const map = guessColumns(rows[0]);
  assert.deepEqual([map.customer, map.invoice, map.amount, map.paid, map.due, map.phone], [0, 1, 2, 3, 4, 5]);
  const { accounts, skipped } = rowsToAccounts(rows.slice(1), map, TODAY);
  assert.equal(accounts.length, 2);
  assert.equal(accounts[0].amount, 45000);
  assert.equal(accounts[0].due, '2026-11-15');
  assert.equal(skipped[0].why, 'total');
  const r2 = rowsToAccounts([['Pedro', '85000']], guessColumns(['Nombre', 'Saldo pendiente']), TODAY);
  assert.equal(r2.accounts[0].amount, 85000);
  assert.equal(balance(r2.accounts[0]), 85000);
});

test('ledger check removes the total line and checks the written sum', () => {
  const r = checkLedger([{ customer: 'Carlos', amount: '45,000' }, { customer: 'Total', amount: '57,500' }, { customer: 'Maria', amount: '12500' }], '57,500');
  assert.equal(r.rows.length, 2);
  assert.equal(r.totalOk, true);
  assert.equal(checkLedger([{ customer: 'A', amount: 100 }], 200).totalOk, false);
});

test('dashboard metrics', () => {
  const accounts = [acc({ customer: 'A', amount: 45000, due: '2026-11-15' }), acc({ customer: 'B', amount: 12500, due: '2026-11-20', promise: { date: '2026-12-04' } }), acc({ customer: 'C', amount: 5000, paid: 5000 })];
  const m = metrics(accounts, [{ amount: 5000, date: '2026-11-28', confirmed: true }], TODAY);
  assert.equal(m.outstanding, 57500);
  assert.equal(m.overdue, 45000);
  assert.equal(m.promised, 12500);
  assert.equal(m.recovered, 5000);
  assert.equal(m.aging['1–30'], 45000);
});
