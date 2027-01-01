import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';

export const DATA = path.resolve(process.env.DATA_DIR || './data');
const TMP = path.join(DATA, 'tmp');
const RESERVE = 2 * 1024 ** 3; // always keep 2 GB free for the OS and the database

// The host has 1 GB of RAM: decode one image at a time and keep no cache.
sharp.cache(false);
sharp.concurrency(1);
let chain = Promise.resolve();
const serial = (fn) => {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
};

export class UserError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function init() {
  await fsp.rm(TMP, { recursive: true, force: true });
  await fsp.mkdir(TMP, { recursive: true });
}
export async function disk() {
  const s = await fsp.statfs(DATA);
  return { free: Math.max(0, s.bavail * s.bsize - RESERVE), total: s.blocks * s.bsize };
}

export const dirOf = (eventId) => path.join(DATA, 'events', String(eventId));
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' };
export const fileOf = (p, size) =>
  path.join(dirOf(p.event_id), size === 'orig' ? `${p.key}.${p.ext}` : `${p.key}.${size}.webp`);

const STALL = Number(process.env.UPLOAD_STALL_MS || 45e3);

let active = 0;
/** Stream an upload to disk, validate it by decoding, and write the resized copies. */
export async function receive(stream, eventId, maxBytes) {
  if (active >= 80) throw new UserError(503, 'Lots of photos arriving at once. Retrying shortly.');
  active++;
  const key = crypto.randomUUID();
  const tmp = path.join(TMP, key);
  const made = [];
  try {
    if ((await disk()).free < maxBytes) throw new UserError(507, 'The server is out of space.');
    let bytes = 0;
    const limit = new Transform({
      transform(chunk, _e, cb) {
        bytes += chunk.length;
        cb(bytes > maxBytes ? new UserError(413, 'That photo is too large.') : null, chunk);
      },
    });
    // A phone that walked out of range must not hold a place in the queue.
    const gone = new AbortController();
    let timer;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => gone.abort(), STALL); };
    alive(); limit.on('data', alive);
    try {
      await pipeline(stream, limit, fs.createWriteStream(tmp, { flush: true }), { signal: gone.signal });
    } catch (e) {
      throw gone.signal.aborted ? new UserError(408, 'The upload stopped. Please try again.') : e;
    } finally { clearTimeout(timer); }

    const out = await serial(async () => {
      const img = sharp(tmp, { limitInputPixels: 120e6 });
      const m = await img.metadata().catch(() => ({}));
      const ext = EXT[m.format];
      if (!ext) throw new UserError(415, 'That file isn’t a photo we can read. Try JPEG or PNG.');
      // Only ordinary JPEGs are decoded in strips. Anything else is held in memory whole, and there is little of it.
      if (m.width * m.height > (ext === 'jpg' && !m.isProgressive ? 120e6 : 50e6)) throw new UserError(415, 'That picture has too many pixels. Try a smaller copy.');
      const turned = (m.orientation ?? 1) >= 5;
      const photo = {
        event_id: eventId, key, ext,
        width: turned ? m.height : m.width, height: turned ? m.width : m.height,
      };
      await fsp.mkdir(dirOf(eventId), { recursive: true });
      let from = tmp; // the thumbnail is made from the 1600px copy, so the original is decoded once
      for (const [size, px, quality] of [['view', 1600, 80], ['thumb', 480, 72]]) {
        const f = fileOf(photo, size);
        made.push(f);
        // Re-encoding drops EXIF, so guests never see each other's GPS location.
        const r = await sharp(from, { limitInputPixels: 120e6 }).rotate()
          .resize(px, px, { fit: 'inside', withoutEnlargement: true }).webp({ quality, effort: 2 }).toFile(f)
          .catch(() => { throw new UserError(415, 'That photo looks damaged and can’t be read.'); });
        bytes += r.size;
        from = f;
      }
      return photo;
    });
    const orig = fileOf(out, 'orig');
    made.push(orig);
    await fsp.rename(tmp, orig);
    return { ...out, bytes };
  } catch (e) {
    await Promise.all(made.map((f) => fsp.rm(f, { force: true })));
    throw e;
  } finally {
    active--;
    await fsp.rm(tmp, { force: true });
  }
}

export const removeFiles = (photos) =>
  Promise.all(photos.flatMap((p) => ['orig', 'view', 'thumb'].map((s) => fsp.rm(fileOf(p, s), { force: true }))));
export const removeEventDir = (id) => fsp.rm(dirOf(id), { recursive: true, force: true });
