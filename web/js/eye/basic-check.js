/* Quick check of any photo (type, size, light, blur); used for gallery and optional photos. */
const MAGIC = { jpg:[0xFF, 0xD8, 0xFF], png:[0x89, 0x50, 0x4E, 0x47] }, MIME = { jpg:'image/jpeg', png:'image/png' };
function sniff(buf) { const u = new Uint8Array(buf.slice(0, 8)); for (const k in MAGIC) if (MAGIC[k].every((b, i) => u[i] === b)) return k; return ''; }
const PHOTO = { minSide:600, maxMB:15, lumMin:45, lumMax:225, sharpMin:10 };
async function checkPhoto(file, what, min) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!['jpg', 'jpeg', 'png'].includes(ext)) return { ok:false, msg:'Only JPG or PNG photos are accepted.' };
  if (file.size > PHOTO.maxMB * 1048576) return { ok:false, msg:'The photo is larger than ' + PHOTO.maxMB + ' MB.' };
  const buf = await file.arrayBuffer(), kind = sniff(buf);
  if (kind !== 'jpg' && kind !== 'png') return { ok:false, msg:'This is not a real JPG or PNG photo.' };
  const url = URL.createObjectURL(new Blob([buf], { type:MIME[kind] }));
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('The photo could not be opened.')); i.src = url; });
    const w = im.naturalWidth, h = im.naturalHeight;
    min = min || PHOTO.minSide; if (Math.min(w, h) < min) return { ok:false, msg:'The photo is too small (' + w + ' × ' + h + '). Its shorter side must be at least ' + min + ' pixels. Move closer or use a higher camera setting.' };
    const W = 256, H = Math.max(32, Math.round(W * h / w)), c = document.createElement('canvas'); c.width = W; c.height = H;
    const cx = c.getContext('2d'); cx.drawImage(im, 0, 0, W, H);
    const d = cx.getImageData(0, 0, W, H).data, g = new Float32Array(W * H); let sum = 0;
    for (let i = 0; i < W * H; i++) { g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000; sum += g[i]; }
    const mean = sum / (W * H);
    if (mean < PHOTO.lumMin) return { ok:false, msg:'The photo is too dark. Use more light.', soft:{ ok:true, buf, type:MIME[kind], name:file.name, size:file.size, w, h } };
    if (mean > PHOTO.lumMax) return { ok:false, msg:'The photo is too bright or washed out. Reduce the glare.', soft:{ ok:true, buf, type:MIME[kind], name:file.name, size:file.size, w, h } };
    let s1 = 0, s2 = 0, n = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W]; s1 += l; s2 += l * l; n++; }
    if (s2 / n - (s1 / n) * (s1 / n) < PHOTO.sharpMin) return { ok:false, msg:'The photo is blurry. Hold the camera steady and focus on the ' + what + '.', soft:{ ok:true, buf, type:MIME[kind], name:file.name, size:file.size, w, h } };
    return { ok:true, buf, type:MIME[kind], name:file.name, size:file.size, w, h };
  } catch (e) { return { ok:false, msg:e.message || 'The photo could not be checked.' }; }
  finally { URL.revokeObjectURL(url); }
}
/* ---------- eye photos: guided camera, enhancement and viewer (all inside the browser, nothing is sent to another service) ---------- */
