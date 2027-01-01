import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ZipArchive } from 'archiver';
import { pool, q, one, tx, migrate } from './db.js';
import * as auth from './auth.js';
import * as store from './storage.js';

const { UserError } = store;
const TZ = process.env.APP_TZ || 'Asia/Kuala_Lumpur';
const GB = 1024 ** 3, MB = 1024 ** 2;
const THEMES = ['pearl', 'midnight', 'rose', 'emerald'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), payment=()',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  const site = req.get('sec-fetch-site');
  const from = req.get('origin');
  // Older browsers send no sec-fetch-site, so the origin is checked as well.
  const foreign = (site && site !== 'same-origin') || (from && from.replace(/^https?:\/\//, '') !== req.get('host'));
  if (!['GET', 'HEAD'].includes(req.method) && foreign)
    return res.status(403).json({ error: 'Cross-site request blocked.' });
  next();
});

const api = express.Router();
api.use(express.json({ limit: '100kb' }));
api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const audit = (req, action) => q('INSERT INTO audit (actor, action) VALUES ($1, $2)', [req.user.username, action]);
const clean = (v) => v.replace(/[\0-\x08\x0b-\x1f\x7f]/g, ' ').trim(); // Postgres refuses \0
const text = (v, max, label) => {
  if (typeof v !== 'string' || v.length > max) throw new UserError(400, `${label} is too long or missing.`);
  return clean(v);
};
const date = (v, label) => {
  if (v === null || v === '') return null;
  const d = new Date(/^(19|20|21)\d\d-\d\d-\d\d$/.test(v) ? v : NaN); // 30 February rolls over, so compare it back
  if (Number.isNaN(+d) || d.toISOString().slice(0, 10) !== v) throw new UserError(400, `${label} is not a valid date.`);
  return v;
};
const number = (v, min, max, label) => {
  if (typeof v !== 'number' || !(v >= min && v <= max)) throw new UserError(400, `${label} must be between ${min} and ${max}.`);
  return v;
};
const bool = (v) => { if (typeof v !== 'boolean') throw new UserError(400, 'Expected true or false.'); return v; };
const intId = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 2 ** 31 - 1) throw new UserError(404, 'Not found.'); return n; };

const upTo = (v, max) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : undefined; };
const cursor = (v) => upTo(v, Number.MAX_SAFE_INTEGER) ?? Number.MAX_SAFE_INTEGER;

async function settings() {
  const s = Object.fromEntries((await q('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
  return { public_url: s.public_url ?? process.env.PUBLIC_URL ?? '', max_file_mb: Number(s.max_file_mb ?? 30) };
}

/* ---------- accounts ---------- */
api.get('/health', async (_req, res) => { await q('SELECT 1'); res.json({ ok: true }); });
api.post('/login', auth.login);
api.post('/logout', auth.logout);
api.get('/me', auth.requireUser, auth.me);
api.post('/me/password', auth.requireUser, auth.changePassword);

/* ---------- guests (no login, the code in the QR is the key) ---------- */
const EVENT_OPEN = `(e.uploads_open AND (e.closes_on IS NULL OR e.closes_on >= (now() AT TIME ZONE '${TZ}')::date))`;
async function guestEvent(req) {
  const e = await one(`SELECT e.*, ${EVENT_OPEN} AS open FROM events e JOIN users u ON u.id = e.user_id
    WHERE e.code = $1 AND u.active`, [String(req.params.code).replace(/\0/g, '')]);
  if (!e) throw new UserError(404, 'This collage link isn’t active.');
  return e;
}
const guestHash = (req) => {
  const id = req.get('x-guest') ?? '';
  if (!UUID.test(id)) throw new UserError(400, 'Please reload the page and try again.');
  return auth.sha(id);
};
const guestPhoto = (p, me) => ({ id: p.id, key: p.key, w: p.width, h: p.height, name: p.guest_name, at: p.created_at, mine: p.guest_hash === me });

api.get('/g/:code', async (req, res) => {
  const e = await guestEvent(req), me = guestHash(req);
  const mine = (await one('SELECT count(*) n FROM photos WHERE event_id = $1 AND guest_hash = $2', [e.id, me])).n;
  res.json({
    title: e.title, date: e.event_date, message: e.message, theme: e.theme, open: e.open, gallery: e.gallery_open,
    full: e.used_bytes >= e.quota_bytes, maxPerGuest: e.max_per_guest, mine, maxFileMb: (await settings()).max_file_mb,
  });
});
api.get('/g/:code/photos', async (req, res) => {
  const e = await guestEvent(req), me = guestHash(req);
  const before = cursor(req.query.before);
  const rows = await q(`SELECT * FROM photos WHERE event_id = $1 AND id < $2 AND (guest_hash = $3 OR ($4 AND NOT hidden))
    ORDER BY id DESC LIMIT 60`, [e.id, before, me, e.gallery_open]);
  res.json(rows.map((p) => guestPhoto(p, me)));
});
api.post('/g/:code/photos', async (req, res) => {
  const e = await guestEvent(req), me = guestHash(req);
  // The same id comes back when a phone never heard the answer, so the photo is not stored twice.
  const id = UUID.test(req.get('x-upload-id') ?? '') ? req.get('x-upload-id') : null;
  const earlier = async (run) => id && (await run('SELECT * FROM photos WHERE event_id = $1 AND guest_hash = $2 AND upload_id = $3', [e.id, me, id]))[0];
  const had = await earlier(q);
  if (had) { req.resume(); return res.status(201).json(guestPhoto(had, me)); }
  if (!e.open) throw new UserError(403, 'Uploads are closed for this collage.');
  const max = (await settings()).max_file_mb * MB;
  const size = Number(req.get('content-length')) || 0;
  if (size > max) throw new UserError(413, `Photos can be up to ${max / MB} MB.`);
  if (e.used_bytes + size > e.quota_bytes) throw new UserError(507, 'This collage is full. Thank you for all the photos!');
  let name = '';
  try { name = clean(decodeURIComponent(req.get('x-guest-name') ?? '').slice(0, 60)); } catch { /* unreadable name */ }
  const f = await store.receive(req, e.id, max);
  try {
    const saved = await tx(async (t) => {
      // The row lock taken here makes the quota and per-guest limits exact under parallel uploads.
      const [ok] = await t(`UPDATE events SET used_bytes = used_bytes + $2
        WHERE id = $1 AND used_bytes + $2 <= quota_bytes RETURNING max_per_guest`, [e.id, f.bytes]);
      const twin = await earlier(t);
      if (twin) throw Object.assign(new Error('already stored'), { twin });
      if (!ok) throw new UserError(507, 'This collage is full. Thank you for all the photos!');
      if (ok.max_per_guest) {
        const [{ n }] = await t('SELECT count(*) n FROM photos WHERE event_id = $1 AND guest_hash = $2', [e.id, me]);
        if (n >= ok.max_per_guest) throw new UserError(403, `That’s your ${ok.max_per_guest} photos. Thank you!`);
      }
      return (await t(`INSERT INTO photos (event_id, key, guest_hash, guest_name, ext, width, height, bytes, upload_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [e.id, f.key, me, name, f.ext, f.width, f.height, f.bytes, id]))[0];
    });
    res.status(201).json(guestPhoto(saved, me));
  } catch (err) {
    await store.removeFiles([f]);
    if (err.twin) return res.status(201).json(guestPhoto(err.twin, me));
    throw err;
  }
});

async function deletePhotos(eventId, where, params) {
  const gone = await tx(async (t) => {
    await t('SELECT 1 FROM events WHERE id = $1 FOR UPDATE', [eventId]);
    const rows = await t(`DELETE FROM photos WHERE event_id = $1 AND ${where} RETURNING *`, [eventId, ...params]);
    const sum = rows.reduce((a, p) => a + p.bytes, 0);
    await t('UPDATE events SET used_bytes = greatest(0, used_bytes - $2) WHERE id = $1', [eventId, sum]);
    return rows;
  });
  await store.removeFiles(gone);
  return gone.length;
}
api.delete('/g/:code/photos/:id', async (req, res) => {
  const e = await guestEvent(req);
  res.json({ deleted: await deletePhotos(e.id, 'id = $2 AND guest_hash = $3', [intId(req.params.id), guestHash(req)]) });
});

/* ---------- one collage: its owner, or any admin ---------- */
const own = express.Router({ mergeParams: true });
own.use(auth.requireUser, async (req, _res, next) => {
  const e = await one(`SELECT e.*, u.username, u.active, ${EVENT_OPEN} AS open FROM events e JOIN users u ON u.id = e.user_id
    WHERE e.id = $1`, [intId(req.params.eventId)]);
  if (!e || (req.user.role !== 'admin' && e.user_id !== req.user.id)) throw new UserError(404, 'Collage not found.');
  req.event = e;
  next();
});
const EVENT_FIELDS = {
  title: (v) => text(v, 80, 'Title') || (() => { throw new UserError(400, 'Title can’t be empty.'); })(),
  event_date: (v) => date(v, 'Event date'),
  message: (v) => text(v, 240, 'Message'),
  theme: (v) => { if (!THEMES.includes(v)) throw new UserError(400, 'Unknown theme.'); return v; },
  uploads_open: bool,
  gallery_open: bool,
};
const ADMIN_FIELDS = {
  quota_bytes: (v) => Math.round(number(v, 0, 1000 * GB, 'Storage limit')),
  max_per_guest: (v) => Math.round(number(v, 0, 10000, 'Photos per guest')),
  closes_on: (v) => date(v, 'Closing date'),
};
const eventStats = async (id) => one(`SELECT count(*) photos, count(DISTINCT guest_hash) guests,
  count(*) FILTER (WHERE favourite) favourites FROM photos WHERE event_id = $1`, [id]);
const eventOut = async (e) => ({
  id: e.id, code: e.code, username: e.username, active: e.active, title: e.title, event_date: e.event_date,
  message: e.message, theme: e.theme, quota_bytes: e.quota_bytes, used_bytes: e.used_bytes, open: e.open,
  uploads_open: e.uploads_open, gallery_open: e.gallery_open, max_per_guest: e.max_per_guest, closes_on: e.closes_on,
  ...(await eventStats(e.id)), public_url: (await settings()).public_url,
});
own.get('/', async (req, res) => res.json(await eventOut(req.event)));
own.patch('/', async (req, res) => {
  const allowed = req.user.role === 'admin' ? { ...EVENT_FIELDS, ...ADMIN_FIELDS } : EVENT_FIELDS;
  const entries = Object.entries(req.body ?? {}).map(([k, v]) => {
    if (!Object.hasOwn(allowed, k)) throw new UserError(403, `You can’t change ${k}.`);
    return [k, allowed[k](v)];
  });
  if (entries.length) {
    await q(`UPDATE events SET ${entries.map(([k], i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [req.event.id, ...entries.map(([, v]) => v)]);
    if (req.user.role === 'admin') await audit(req, `Updated ${req.event.username}: ${entries.map(([k]) => k).join(', ')}`);
  }
  const e = await one(`SELECT e.*, u.username, u.active, ${EVENT_OPEN} AS open FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = $1`, [req.event.id]);
  res.json(await eventOut(e));
});
const FILTERS = { all: 'true', favourites: 'favourite', hidden: 'hidden' };
own.get('/photos', async (req, res) => {
  const before = cursor(req.query.before);
  const limit = upTo(req.query.limit, 300) ?? 60;
  const filter = Object.hasOwn(FILTERS, req.query.filter ?? '') ? FILTERS[req.query.filter] : 'true';
  res.json((await q(`SELECT * FROM photos WHERE event_id = $1 AND id < $2 AND ${filter} ORDER BY id DESC LIMIT $3`,
    [req.event.id, before, limit])).map((p) => ({
    id: p.id, key: p.key, w: p.width, h: p.height, name: p.guest_name, at: p.created_at, bytes: p.bytes,
    favourite: p.favourite, hidden: p.hidden,
  })));
});
const idList = (v) => {
  if (!Array.isArray(v) || !v.length || v.length > 1000 || !v.every(Number.isSafeInteger)) throw new UserError(400, 'Pick some photos first.');
  return v;
};
own.patch('/photos', async (req, res) => {
  const { ids, favourite, hidden } = req.body ?? {};
  await q(`UPDATE photos SET favourite = coalesce($3, favourite), hidden = coalesce($4, hidden)
    WHERE event_id = $1 AND id = ANY($2)`,
  [req.event.id, idList(ids), favourite === undefined ? null : bool(favourite), hidden === undefined ? null : bool(hidden)]);
  res.json({ ok: true });
});
own.post('/photos/delete', async (req, res) => {
  const n = await deletePhotos(req.event.id, 'id = ANY($2)', [idList(req.body?.ids)]);
  await audit(req, `Deleted ${n} photo${n === 1 ? '' : 's'} from ${req.event.username}`);
  res.json({ deleted: n });
});
own.get('/zip', async (req, res) => {
  const filter = req.query.filter === 'favourites' ? 'favourite' : 'true';
  const rows = await q(`SELECT * FROM photos WHERE event_id = $1 AND ${filter} ORDER BY id`, [req.event.id]);
  if (!rows.length) throw new UserError(404, 'There are no photos to download yet.');
  res.attachment(`${req.event.title.replace(/[^\p{L}\p{N} &-]/gu, '').trim() || 'collage'}.zip`);
  const zip = new ZipArchive({ store: true }); // photos are already compressed
  zip.on('error', (e) => { console.error('zip:', e.message); res.destroy(); });
  zip.on('warning', (e) => console.error('zip:', e.message));
  res.on('close', () => { if (!res.writableFinished) zip.abort(); });
  zip.pipe(res);
  rows.forEach((p, i) => {
    const who = p.guest_name.replace(/[^\p{L}\p{N} -]/gu, '').trim();
    zip.file(store.fileOf(p, 'orig'), { name: `${String(i + 1).padStart(4, '0')}${who ? ` ${who}` : ''}.${p.ext}` });
  });
  await zip.finalize();
});
api.use('/events/:eventId', own);

/* ---------- admin ---------- */
const admin = express.Router();
admin.use(auth.requireUser, auth.requireAdmin);
admin.get('/overview', async (_req, res) => {
  const [users, disk, conf, log] = await Promise.all([
    q(`SELECT u.id, u.username, u.active, u.created_at, u.last_login_at, e.id event_id, e.code, e.title, e.event_date, e.theme,
        e.quota_bytes, e.used_bytes, ${EVENT_OPEN} AS open, e.closes_on, count(p.id) photos, count(DISTINCT p.guest_hash) guests,
        (SELECT array_agg(key) FROM (SELECT key FROM photos WHERE event_id = e.id ORDER BY id DESC LIMIT 5) x) covers
      FROM users u JOIN events e ON e.user_id = u.id LEFT JOIN photos p ON p.event_id = e.id
      WHERE u.role = 'host' GROUP BY u.id, e.id ORDER BY u.id DESC`),
    store.disk(), settings(), q('SELECT * FROM audit ORDER BY id DESC LIMIT 40'),
  ]);
  res.json({ users, disk, settings: conf, log });
});
admin.post('/users', async (req, res) => {
  const b = req.body ?? {};
  const username = String(b.username ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username))
    throw new UserError(400, 'Username: 3 to 32 letters, numbers, dots or dashes.');
  const password = b.password ? String(b.password) : auth.randomCode(10);
  if (password.length < 8) throw new UserError(400, 'Password needs at least 8 characters.');
  const title = EVENT_FIELDS.title(b.title), day = date(b.event_date ?? null, 'Event date');
  const quota = ADMIN_FIELDS.quota_bytes(b.quota_bytes), theme = EVENT_FIELDS.theme(b.theme ?? 'pearl');
  const hash = await auth.hashPassword(password);
  const eventId = await tx(async (t) => {
    const [u] = await t(`INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'host')
      ON CONFLICT DO NOTHING RETURNING id`, [username, hash]);
    if (!u) throw new UserError(409, 'That username is taken.');
    return (await t(`INSERT INTO events (user_id, code, title, event_date, theme, quota_bytes)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [u.id, auth.randomCode(10), title, day, theme, quota]))[0].id;
  });
  await audit(req, `Created ${username}`);
  res.status(201).json({ username, password, eventId });
});
const hostUser = async (req) => {
  const u = await one(`SELECT u.*, e.id event_id FROM users u JOIN events e ON e.user_id = u.id WHERE u.id = $1 AND role = 'host'`, [intId(req.params.id)]);
  if (!u) throw new UserError(404, 'User not found.');
  return u;
};
admin.patch('/users/:id', async (req, res) => {
  const u = await hostUser(req), active = bool(req.body?.active);
  await q('UPDATE users SET active = $2 WHERE id = $1', [u.id, active]);
  await audit(req, `${active ? 'Resumed' : 'Paused'} ${u.username}`);
  res.json({ ok: true });
});
admin.post('/users/:id/password', async (req, res) => {
  const u = await hostUser(req), password = auth.randomCode(10);
  await q('UPDATE users SET password_hash = $2 WHERE id = $1', [u.id, await auth.hashPassword(password)]);
  await q('DELETE FROM sessions WHERE user_id = $1', [u.id]);
  await audit(req, `Reset password for ${u.username}`);
  res.json({ username: u.username, password });
});
admin.delete('/users/:id', async (req, res) => {
  const u = await hostUser(req);
  await q('DELETE FROM users WHERE id = $1', [u.id]);
  await store.removeEventDir(u.event_id);
  await audit(req, `Deleted ${u.username} and all their photos`);
  res.json({ ok: true });
});
admin.patch('/settings', async (req, res) => {
  const b = req.body ?? {}, set = {};
  if ('public_url' in b) {
    const v = text(b.public_url, 200, 'Public address').replace(/\/+$/, '');
    if (v && !/^https?:\/\/[^\s/]+$/.test(v)) throw new UserError(400, 'Public address should look like https://example.com');
    set.public_url = v;
  }
  if ('max_file_mb' in b) set.max_file_mb = String(Math.round(number(b.max_file_mb, 1, 100, 'Photo size limit')));
  for (const [k, v] of Object.entries(set))
    await q('INSERT INTO settings VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [k, v]);
  await audit(req, `Changed settings: ${Object.keys(set).join(', ')}`);
  res.json(await settings());
});
api.use('/admin', admin);
api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
app.use('/api', api);

/* ---------- images: resized copies are reachable by unguessable key, originals need the owner ---------- */
const findPhoto = async (key) => {
  const p = UUID.test(key) && await one('SELECT p.*, e.user_id FROM photos p JOIN events e ON e.id = p.event_id WHERE p.key = $1', [key]);
  if (!p) throw new UserError(404, 'Photo not found.');
  return p;
};
app.get('/img/:key/orig', auth.requireUser, async (req, res) => {
  const p = await findPhoto(req.params.key);
  if (req.user.role !== 'admin' && p.user_id !== req.user.id) throw new UserError(404, 'Photo not found.');
  res.set('Cache-Control', 'private, no-store');
  res.download(store.fileOf(p, 'orig'), `photo-${p.id}.${p.ext}`);
});
app.get('/img/:key/:size', async (req, res) => {
  if (!['thumb', 'view'].includes(req.params.size)) throw new UserError(404, 'Photo not found.');
  const p = await findPhoto(req.params.key);
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(store.fileOf(p, req.params.size), { cacheControl: false });
});

/* ---------- web app ---------- */
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist');
app.get(/^\/pg(\/.*)?$/, (req, res) => res.redirect(302, `/${(req.params[0] ?? '').replace(/^\/+/, '') || 'login'}`));
app.use('/assets', express.static(path.join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
app.use(express.static(DIST, { index: false, maxAge: '1h' }));
app.get(/.*/, (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(DIST, 'index.html')));

app.use((err, req, res, _next) => {
  req.resume(); // drain an aborted upload so the browser can read the answer
  const status = err.status ?? err.statusCode ?? 500;
  if (status >= 500 && !(err instanceof UserError) && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(err);
  if (res.headersSent) return res.destroy();
  res.status(status).json({ error: err instanceof UserError ? err.message : status < 500 ? 'Bad request.' : 'Something went wrong. Please try again.' });
});

await migrate();
await store.init();
if (!(await one(`SELECT 1 FROM users WHERE role = 'admin'`))) {
  const pw = process.env.ADMIN_PASSWORD || auth.randomCode(14);
  const name = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  await q(`INSERT INTO users (username, password_hash, role) VALUES ($1, $2, 'admin')`, [name, await auth.hashPassword(pw)]);
  console.log(`Created admin login "${name}"${process.env.ADMIN_PASSWORD ? '' : ` with password: ${pw}`}`);
}
const server = app.listen(Number(process.env.PORT || 3700), process.env.HOST || '0.0.0.0', () => console.log('photo-collage listening', server.address()));
server.requestTimeout = 15 * 60e3; // slow venue wifi
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => pool.end().then(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); });
