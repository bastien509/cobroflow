// Image preparation, all on the device:
//  - looks for photo-editor signatures in the original file (Photoshop, Canva, PicsArt…) before anything else,
//  - redraws the image on a canvas, which drops EXIF (GPS position, phone model, time),
//  - scales it so text stays readable (ledgers and receipts need more pixels than a leaf photo).

const MAX_SIDE = 1280;
const EDITORS = ['Adobe Photoshop', 'Photoshop', 'GIMP', 'Canva', 'PicsArt', 'Snapseed', 'Pixelmator', 'Lightroom', 'Paint.NET', 'Photopea', 'Fotor', 'Affinity'];

/** Finds editor names in the first 128 KB of the original file (EXIF Software / XMP CreatorTool). */
export async function editorSignature(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 131072).arrayBuffer());
    const text = new TextDecoder('latin1').decode(head);
    return EDITORS.find((e) => text.includes(e)) || null;
  } catch {
    return null;
  }
}

export async function preparePhoto(file) {
  const editor = await editorSignature(file);
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  const base64 = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
  return { base64, mimeType: 'image/jpeg', url: URL.createObjectURL(blob), width: w, height: h, bytes: blob.size, originalBytes: file.size, editor };
}
