/* Draws finished collages in the browser, so the small server never has to. */
const INK = { pearl: ['#f3eee7', '#241d17'], midnight: ['#0a0d16', '#f1e6d3'], rose: ['#f7e6e3', '#4a1626'], emerald: ['#06170f', '#ecdfb6'] };
export const SHAPES = { portrait: [2400, 3000], square: [2700, 2700], landscape: [3200, 1800] };
export const paper = (theme) => INK[theme] ?? INK.pearl;

function rng(seed) { // mulberry32: the same shuffle always draws the same collage
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffled = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const cache = new Map();
async function load(p, size) {
  const src = `/img/${p.key}/${size}`;
  if (!cache.has(src)) {
    const img = new Image();
    img.src = src;
    cache.set(src, img.decode().then(() => img, () => { cache.delete(src); return null; }));
  }
  return cache.get(src);
}
async function loadAll(photos, size) {
  const out = new Array(photos.length);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < photos.length) { const i = next++; out[i] = await load(photos[i], size); } }));
  return out.filter(Boolean);
}
function cover(c, img, x, y, w, h) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight), sw = w / s, sh = h / s;
  // Bias crops upward: faces are rarely in the bottom third.
  c.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) * 0.35, sw, sh, x, y, w, h);
}
function split(imgs, x, y, w, h, gap, r, out) {
  if (imgs.length === 1) { out.push([imgs[0], x, y, w, h]); return; }
  const k = imgs.length === 2 ? 1 : Math.min(imgs.length - 1, Math.max(1, Math.round(imgs.length * (0.36 + r() * 0.28))));
  const weight = (l) => l.length ** 0.92;
  const a = imgs.slice(0, k), b = imgs.slice(k), f = weight(a) / (weight(a) + weight(b));
  if (w > h * (0.9 + r() * 0.25)) { const cut = (w - gap) * f; split(a, x, y, cut, h, gap, r, out); split(b, x + cut + gap, y, w - gap - cut, h, gap, r, out); }
  else { const cut = (h - gap) * f; split(a, x, y, w, cut, gap, r, out); split(b, x, y + cut + gap, w, h - gap - cut, gap, r, out); }
}
// Bodoni's hairlines are too thin to print, so give them a little body.
function inkTitle(c, t, x, y, fs) { c.strokeStyle = c.fillStyle; c.lineWidth = fs * 0.012; c.lineJoin = 'round'; c.strokeText(t, x, y); c.fillText(t, x, y); }
const inHeart = (u, v) => { const x = u * 1.25, y = -v * 1.2 + 0.12; const a = x * x + y * y - 1; return a * a * a - x * x * y * y * y <= 0; };

export async function drawCollage(canvas, { photos, layout, shape, theme, title, date, seed, scale = 1 }) {
  const [W, H] = SHAPES[shape].map((n) => Math.round(n * scale));
  const u = Math.min(W, H) / 100, r = rng(seed), [bg, ink] = paper(theme);
  const imgs = await loadAll(shuffled(photos, r), scale === 1 && photos.length <= 40 ? 'view' : 'thumb');
  await document.fonts.load(`italic 40px "Bodoni Moda Variable"`);
  if (!imgs.length) throw new Error('No photos could be loaded.');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  const m = 3.2 * u, foot = title ? 15 * u : m, w = W - 2 * m, h = H - m - foot;
  const round = (x, y, a, b, rad) => { c.beginPath(); c.roundRect(x, y, a, b, rad); };

  if (layout === 'mosaic') {
    const cells = [];
    split(imgs, m, m, w, h, 0.9 * u, r, cells);
    for (const [img, x, y, a, b] of cells) { c.save(); round(x, y, a, b, Math.min(1.6 * u, a / 6, b / 6)); c.clip(); cover(c, img, x, y, a, b); c.restore(); }
  } else if (layout === 'heart') {
    const side = Math.min(w, h), cx = W / 2, cy = m + h / 2;
    let n = 9, cells; // fewer than 10 across no longer reads as a heart; photos repeat to fill it
    do { // grow the grid until every photo has a cell
      n++; cells = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inHeart(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1)) cells.push([i, j]);
    } while (cells.length < imgs.length && n < 26);
    const s = side / n, g = Math.min(0.7 * u, s * 0.07);
    cells.forEach(([i, j], k) => {
      const x = cx - side / 2 + i * s + g / 2, y = cy - side / 2 + j * s + g / 2;
      c.save(); round(x, y, s - g, s - g, s * 0.14); c.clip(); cover(c, imgs[k % imgs.length], x, y, s - g, s - g); c.restore();
    });
  } else {
    const cols = Math.max(1, Math.round(Math.sqrt((imgs.length * w) / h))), rows = Math.ceil(imgs.length / cols);
    const cw = w / cols, ch = h / rows, s = Math.min(cw / 0.95, ch / 1.12) * (imgs.length > 3 ? 1.12 : 0.9);
    const spots = imgs.map((img, i) => {
      const row = Math.floor(i / cols), inRow = Math.min(cols, imgs.length - row * cols);
      return [img, W / 2 + ((i % cols) - (inRow - 1) / 2) * cw + (r() - 0.5) * cw * 0.16, m + (row + 0.5) * ch + (r() - 0.5) * ch * 0.12, (r() - 0.5) * 0.3];
    });
    for (const [img, x, y, a] of shuffled(spots, r)) {
      const pw = s * 0.86, ph = s, b = pw * 0.06;
      c.save(); c.translate(x, y); c.rotate(a);
      c.shadowColor = 'rgba(0,0,0,.34)'; c.shadowBlur = 2.4 * u; c.shadowOffsetY = 0.8 * u;
      c.fillStyle = '#fdfbf7'; round(-pw / 2, -ph / 2, pw, ph, pw * 0.02); c.fill();
      c.shadowColor = 'transparent';
      cover(c, img, -pw / 2 + b, -ph / 2 + b, pw - 2 * b, ph - b * 4.2);
      c.restore();
    }
  }
  if (title) {
    c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    let fs = 7.2 * u;
    const font = () => { c.font = `italic ${fs}px "Bodoni Moda Variable", Georgia, serif`; };
    font();
    while (c.measureText(title).width > w * 0.92 && fs > 2 * u) { fs *= 0.94; font(); }
    inkTitle(c, title, W / 2, H - (date ? 6.6 : 5) * u, fs);
    if (date) { c.font = `500 ${1.9 * u}px "Geist Variable", sans-serif`; c.globalAlpha = 0.7; c.fillText(date, W / 2, H - 3 * u); c.globalAlpha = 1; }
  }
}

export async function drawPoster(canvas, { qr, title, date, theme }) {
  const W = 1500, H = 2100, [bg, ink] = paper(theme), c = canvas.getContext('2d');
  await Promise.all([document.fonts.load('italic 40px "Bodoni Moda Variable"'), document.fonts.load('500 40px "Geist Variable"')]);
  canvas.width = W; canvas.height = H;
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.strokeStyle = ink; c.globalAlpha = 0.28; c.lineWidth = 3; c.beginPath(); c.roundRect(60, 60, W - 120, H - 120, 70); c.stroke(); c.globalAlpha = 1;
  c.fillStyle = ink; c.textAlign = 'center';
  let fs = 170;
  const font = () => { c.font = `italic ${fs}px "Bodoni Moda Variable", Georgia, serif`; };
  font();
  while (c.measureText(title).width > W - 300 && fs > 50) { fs -= 4; font(); }
  inkTitle(c, title, W / 2, 400, fs);
  if (date) { c.font = '500 42px "Geist Variable", sans-serif'; c.fillText(date, W / 2, 500); }
  c.fillStyle = '#fff'; c.beginPath(); c.roundRect(W / 2 - 470, 620, 940, 940, 90); c.fill();
  c.drawImage(await createImageBitmap(qr), W / 2 - 400, 690, 800, 800);
  c.fillStyle = ink;
  c.font = 'italic 92px "Bodoni Moda Variable", Georgia, serif'; c.fillText('Share what you see', W / 2, 1740);
  c.font = '500 42px "Geist Variable", sans-serif'; c.fillText('Scan with your camera. Take a photo. That’s it.', W / 2, 1840);
}
