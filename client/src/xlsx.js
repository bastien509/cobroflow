// Minimal .xlsx reader (first sheet → rows of cells), built on the browser's own unzip
// (DecompressionStream 'deflate-raw') and DOMParser. No third-party parser touches the file,
// and nothing leaves the device.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflate(data) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** Lists the files in a zip: name → () => Promise<Uint8Array>. */
function unzip(buf) {
  const b = new Uint8Array(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not_xlsx');
  const n = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = {};
  const dec = new TextDecoder();
  for (let k = 0; k < n && p + 46 <= b.length; k++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10);
    const csize = u32(b, p + 20);
    const nlen = u16(b, p + 28);
    const xlen = u16(b, p + 30);
    const clen = u16(b, p + 32);
    const off = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
    files[name] = async () => {
      const start = off + 30 + u16(b, off + 26) + u16(b, off + 28);
      const raw = b.subarray(start, start + csize);
      if (method === 0) return raw;
      if (method === 8) return inflate(raw);
      throw new Error('zip_method');
    };
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

const colIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Reads the first worksheet of an .xlsx file into an array of rows (strings and numbers). */
export async function readXlsx(buf, maxRows = 2000) {
  const files = unzip(buf);
  const dec = new TextDecoder();
  const xml = async (name) => (files[name] ? new DOMParser().parseFromString(dec.decode(await files[name]()), 'application/xml') : null);
  const shared = [];
  const ss = await xml('xl/sharedStrings.xml');
  if (ss) for (const si of ss.getElementsByTagName('si')) shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join(''));
  const sheetName = Object.keys(files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort()[0];
  if (!sheetName) throw new Error('no_sheet');
  const sheet = await xml(sheetName);
  const rows = [];
  for (const r of sheet.getElementsByTagName('row')) {
    if (rows.length >= maxRows) break;
    const row = [];
    for (const c of r.getElementsByTagName('c')) {
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent;
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
      else if (t === 'str' || t === 'b' || t === 'e') val = v ?? '';
      else if (v != null && v !== '') val = Number(v);
      row[colIndex(c.getAttribute('r') || '')] = val;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    if (row.some((x) => String(x).trim() !== '')) rows.push(row);
  }
  return rows;
}
