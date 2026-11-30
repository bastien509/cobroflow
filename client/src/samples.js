// Sample transfer receipts for the demo, drawn on a canvas at click time so their dates stay current.
// They are plainly marked "EJEMPLO · datos ficticios": no bank logo, invented names and references.
import { addDays, fmtDate, todayIso } from './rules.js';

const SAMPLES = {
  ok: { status: 'Transferencia completada', amount: 'RD$ 45,000.00', days: -1, ref: () => `BHD-${String(Date.now()).slice(-7)}`, bank: 'BHD', from: 'Carlos Trading SRL', to: 'Materiales Cibao SRL', concept: 'Pago factura F-2055', ok: true },
  dup: { status: 'Transferencia completada', amount: 'RD$ 25,000.00', days: 0, ref: () => 'BR90455120', bank: 'Banreservas', from: 'Pedro Construcción', to: 'Materiales Cibao SRL', concept: 'Abono', ok: true },
  other: { status: 'En proceso', amount: 'RD$ 41,000.00', days: 0, ref: () => `POP${String(Date.now()).slice(-8)}`, bank: 'Banco Popular', from: 'Talleres Rodríguez', to: 'Juan Carlos Gómez', concept: 'Pago', ok: false },
};
export const SAMPLE_LABEL = { ok: 'Correcto', dup: 'Referencia repetida', other: 'Otro beneficiario' };

export function drawReceipt(kind) {
  const s = SAMPLES[kind];
  const W = 720; const H = 1080;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#eef1f5'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ffffff';
  g.beginPath(); g.roundRect(40, 60, W - 80, H - 140, 28); g.fill();
  g.fillStyle = s.ok ? '#1c9b5a' : '#d98a00';
  g.beginPath(); g.arc(W / 2, 170, 46, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  if (s.ok) { g.moveTo(W / 2 - 20, 172); g.lineTo(W / 2 - 4, 188); g.lineTo(W / 2 + 22, 156); } else { g.moveTo(W / 2, 145); g.lineTo(W / 2, 175); g.moveTo(W / 2, 195); g.lineTo(W / 2, 196); }
  g.stroke();
  g.textAlign = 'center';
  g.fillStyle = '#1d2433'; g.font = '600 30px system-ui, Segoe UI, sans-serif';
  g.fillText(s.status, W / 2, 268);
  g.font = '700 58px system-ui, Segoe UI, sans-serif';
  g.fillText(s.amount, W / 2, 350);
  g.font = '400 22px system-ui, Segoe UI, sans-serif'; g.fillStyle = '#6b7280';
  g.fillText(`Transferencia a terceros · ${s.bank}`, W / 2, 392);
  const date = addDays(todayIso(), s.days);
  const [y, m, d] = date.split('-');
  const rows = [
    ['Fecha', `${d}/${m}/${y}  10:4${Math.abs(s.days)} a. m.`],
    ['No. de referencia', s.ref()],
    ['Desde', s.from],
    ['Cuenta origen', '***-**4821'],
    ['Beneficiario', s.to],
    ['Cuenta destino', '***-**0917'],
    ['Concepto', s.concept],
    ['Estado', s.status.replace('Transferencia ', '')],
  ];
  g.textAlign = 'left';
  let yy = 460;
  for (const [k, v] of rows) {
    g.strokeStyle = '#e5e7eb'; g.lineWidth = 2; g.beginPath(); g.moveTo(80, yy - 38); g.lineTo(W - 80, yy - 38); g.stroke();
    g.fillStyle = '#6b7280'; g.font = '400 22px system-ui, Segoe UI, sans-serif'; g.fillText(k, 80, yy);
    g.fillStyle = '#111827'; g.font = '600 23px system-ui, Segoe UI, sans-serif'; g.textAlign = 'right'; g.fillText(v, W - 80, yy); g.textAlign = 'left';
    yy += 62;
  }
  g.save();
  g.translate(W / 2, H / 2 + 120); g.rotate(-0.42);
  g.fillStyle = 'rgba(206,17,38,0.13)'; g.font = '800 64px system-ui, Segoe UI, sans-serif'; g.textAlign = 'center';
  g.fillText('EJEMPLO · FICTICIO', 0, 0);
  g.restore();
  g.fillStyle = '#9ca3af'; g.font = '400 18px system-ui, Segoe UI, sans-serif'; g.textAlign = 'center';
  g.fillText(`Comprobante de ejemplo de CobroFlow · ${fmtDate(date, true)}`, W / 2, H - 40);
  return c;
}

export async function receiptFile(kind) {
  const c = drawReceipt(kind);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  return new File([blob], `comprobante-${kind}.jpg`, { type: 'image/jpeg' });
}
export const receiptThumb = (kind) => drawReceipt(kind).toDataURL('image/jpeg', 0.6);
