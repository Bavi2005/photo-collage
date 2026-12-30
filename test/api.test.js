// Needs a throwaway database: DATABASE_URL=postgres://.../something_test npm test
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import sharp from 'sharp';

if (!/_test$/.test(new URL(process.env.DATABASE_URL ?? 'x://x/').pathname)) throw new Error('DATABASE_URL must point at a *_test database');
const PORT = 3799, URL_ = `http://127.0.0.1:${PORT}`, GB = 2 ** 30;
let proc, dir, admin, db, jpeg;

const call = async (p, { method = 'GET', body, cookie, headers = {}, raw } = {}) => {
  const r = await fetch(URL_ + p, {
    method, redirect: 'manual', body: raw ?? (body && JSON.stringify(body)),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json; try { json = JSON.parse(buf); } catch { /* binary */ }
  return { status: r.status, json, buf, headers: r.headers };
};
const login = async (username, password) => {
  const r = await call('/api/login', { method: 'POST', body: { username, password } });
  return { ...r, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const couple = async (name, quota = GB) => {
  const c = (await call('/api/admin/users', { method: 'POST', cookie: admin, body: { username: name, title: `${name} & Co`, quota_bytes: quota } })).json;
  const { cookie } = await login(c.username, c.password);
  const event = (await call(`/api/events/${c.eventId}`, { cookie })).json;
  return { ...c, cookie, event };
};
const send = (code, guest, raw = jpeg, name = 'Mei') =>
  call(`/api/g/${code}/photos`, { method: 'POST', raw, headers: { 'x-guest': guest, 'x-guest-name': encodeURIComponent(name) } });
const files = async (id) => fs.readdir(path.join(dir, 'events', String(id))).catch(() => []);

before(async () => {
  db = new pg.Client(process.env.DATABASE_URL);
  await db.connect();
  await db.query('DROP TABLE IF EXISTS audit, settings, photos, events, sessions, users CASCADE');
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-'));
  jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#c86' } })
    .withExif({ IFD0: { Make: 'SecretCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '3/1 8/1 0/1' } }).jpeg().toBuffer();
  proc = spawn(process.execPath, ['server/index.js'], { stdio: 'inherit', env: { ...process.env, PORT, HOST: '127.0.0.1', DATA_DIR: dir, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'test-admin-pw' } });
  for (let i = 0; i < 80; i++) { if ((await fetch(`${URL_}/api/health`).catch(() => null))?.ok) break; await new Promise((r) => setTimeout(r, 150)); }
  admin = (await login('admin', 'test-admin-pw')).cookie;
  assert.ok(admin);
});
after(async () => { proc.kill(); await db.end(); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); });

test('guest uploads, couple sees it, GPS is stripped from what guests see', async () => {
  const c = await couple('aisha'), g = crypto.randomUUID();
  const up = await send(c.event.code, g);
  assert.equal(up.status, 201);
  assert.equal(up.json.w, 900);
  const [p] = (await call(`/api/events/${c.eventId}/photos`, { cookie: c.cookie })).json;
  assert.equal(p.name, 'Mei');
  for (const s of ['thumb', 'view']) {
    const img = await call(`/img/${p.key}/${s}`);
    assert.equal(img.status, 200);
    assert.equal((await sharp(img.buf).metadata()).exif, undefined);
  }
  const orig = await call(`/img/${p.key}/orig`, { cookie: c.cookie });
  assert.deepEqual(orig.buf, jpeg);
  assert.equal((await call(`/img/${p.key}/orig`)).status, 401);
  const zip = await call(`/api/events/${c.eventId}/zip`, { cookie: c.cookie });
  assert.equal(zip.buf.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.buf.includes(jpeg));
});

test('one couple cannot touch another couple or admin', async () => {
  const a = await couple('one'), b = await couple('two');
  await send(a.event.code, crypto.randomUUID());
  const [p] = (await call(`/api/events/${a.eventId}/photos`, { cookie: a.cookie })).json;
  for (const [m, u, body] of [['GET', ''], ['GET', '/photos'], ['GET', '/zip'], ['PATCH', '', { title: 'x' }], ['POST', '/photos/delete', { ids: [p.id] }]])
    assert.equal((await call(`/api/events/${a.eventId}${u}`, { method: m, body, cookie: b.cookie })).status, 404, `${m} ${u}`);
  assert.equal((await call(`/api/events/${b.eventId}/photos/delete`, { method: 'POST', body: { ids: [p.id] }, cookie: b.cookie })).json.deleted, 0);
  assert.equal((await call(`/img/${p.key}/orig`, { cookie: b.cookie })).status, 404);
  assert.equal((await call('/api/admin/overview', { cookie: b.cookie })).status, 403);
  assert.equal((await call('/api/admin/overview')).status, 401);
  assert.equal((await call(`/api/events/${b.eventId}`, { method: 'PATCH', cookie: b.cookie, body: { quota_bytes: 99 * GB } })).status, 403);
  assert.equal((await call(`/api/events/${a.eventId}`, { cookie: admin })).status, 200);
});

test('storage limit is exact with parallel uploads, and deleting frees it', async () => {
  const c = await couple('quota'), code = c.event.code;
  await send(code, crypto.randomUUID());
  const each = (await call(`/api/events/${c.eventId}`, { cookie: c.cookie })).json.used_bytes;
  await call(`/api/events/${c.eventId}`, { method: 'PATCH', cookie: admin, body: { quota_bytes: each * 3 + 10 } });
  const rs = await Promise.all(Array.from({ length: 8 }, () => send(code, crypto.randomUUID())));
  assert.equal(rs.filter((r) => r.status === 201).length, 2);
  assert.equal(rs.filter((r) => r.status === 507).length, 6);
  assert.equal((await files(c.eventId)).length, 9, 'rejected uploads leave no files behind');
  const ids = (await call(`/api/events/${c.eventId}/photos`, { cookie: c.cookie })).json.map((p) => p.id);
  await call(`/api/events/${c.eventId}/photos/delete`, { method: 'POST', cookie: c.cookie, body: { ids } });
  assert.equal((await call(`/api/events/${c.eventId}`, { cookie: c.cookie })).json.used_bytes, 0);
  assert.equal((await files(c.eventId)).length, 0);
});

test('guest rules: hidden photos, private gallery, per-guest limit, own deletes only, closed uploads', async () => {
  const c = await couple('rules'), code = c.event.code, g1 = crypto.randomUUID(), g2 = crypto.randomUUID();
  const list = async (g) => (await call(`/api/g/${code}/photos`, { headers: { 'x-guest': g } })).json;
  const set = (body, cookie = admin) => call(`/api/events/${c.eventId}`, { method: 'PATCH', cookie, body });
  const p = (await send(code, g1)).json;
  assert.equal((await list(g2)).length, 1);
  assert.equal((await list(g2))[0].mine, false);
  await call(`/api/events/${c.eventId}/photos`, { method: 'PATCH', cookie: c.cookie, body: { ids: [p.id], hidden: true } });
  assert.equal((await list(g2)).length, 0);
  await call(`/api/events/${c.eventId}/photos`, { method: 'PATCH', cookie: c.cookie, body: { ids: [p.id], hidden: false } });
  await set({ gallery_open: false }, c.cookie);
  assert.equal((await list(g2)).length, 0);
  assert.equal((await list(g1)).length, 1);
  const del = (g) => call(`/api/g/${code}/photos/${p.id}`, { method: 'DELETE', headers: { 'x-guest': g } });
  assert.equal((await del(g2)).json.deleted, 0);
  assert.equal((await del(g1)).json.deleted, 1);
  await set({ max_per_guest: 1 });
  const both = await Promise.all([send(code, g1), send(code, g1)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 403]);
  await set({ max_per_guest: 0, closes_on: '2020-01-01' });
  assert.equal((await send(code, g2)).status, 403);
  await set({ closes_on: null });
  assert.equal((await send(code, g2)).status, 201);
});

test('rejects non-images and oversized files cleanly', async () => {
  const c = await couple('junk'), g = crypto.randomUUID();
  assert.equal((await send(c.event.code, g, Buffer.from('<script>alert(1)</script>'))).status, 415);
  assert.equal((await send(c.event.code, g, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).status, 415);
  assert.equal((await send(c.event.code, g, jpeg.subarray(0, 400))).status, 415);
  await call('/api/admin/settings', { method: 'PATCH', cookie: admin, body: { max_file_mb: 1 } });
  assert.equal((await send(c.event.code, g, Buffer.alloc(2 ** 21))).status, 413);
  await call('/api/admin/settings', { method: 'PATCH', cookie: admin, body: { max_file_mb: 30 } });
  assert.equal((await files(c.eventId)).length, 0);
  assert.equal((await fs.readdir(path.join(dir, 'tmp'))).length, 0);
});

test('admin can pause, reset and delete; sessions follow', async () => {
  const c = await couple('life');
  await send(c.event.code, crypto.randomUUID());
  const u = (await call('/api/admin/overview', { cookie: admin })).json.users.find((x) => x.username === 'life');
  await call(`/api/admin/users/${u.id}`, { method: 'PATCH', cookie: admin, body: { active: false } });
  assert.equal((await call('/api/me', { cookie: c.cookie })).status, 401);
  assert.equal((await call(`/api/g/${c.event.code}`, { headers: { 'x-guest': crypto.randomUUID() } })).status, 404);
  await call(`/api/admin/users/${u.id}`, { method: 'PATCH', cookie: admin, body: { active: true } });
  const { password } = (await call(`/api/admin/users/${u.id}/password`, { method: 'POST', cookie: admin })).json;
  assert.equal((await call('/api/me', { cookie: c.cookie })).status, 401);
  assert.equal((await login('life', c.password)).status, 401);
  assert.equal((await login('life', password)).status, 200);
  await call(`/api/admin/users/${u.id}`, { method: 'DELETE', cookie: admin });
  assert.equal((await files(c.eventId)).length, 0);
  assert.equal((await login('life', password)).status, 401);
});

test('/pg links, cross-site block and login throttling', async () => {
  assert.equal((await call('/pg/login')).headers.get('location'), '/login');
  assert.equal((await call('/pg/admin')).headers.get('location'), '/admin');
  assert.equal((await call('/pg//evil.com')).headers.get('location'), '/evil.com');
  assert.equal((await call('/api/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  let last;
  for (let i = 0; i < 9; i++) last = await login('nobody', 'wrong');
  assert.equal(last.status, 429);
});
