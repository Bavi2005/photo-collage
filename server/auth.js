import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { q, one } from './db.js';

const scrypt = promisify(crypto.scrypt);
const DAYS = 30;
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pw, salt, 64)).toString('hex')}`;
}
export async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
// Unambiguous alphabet: these get read aloud and typed on phones.
export function randomCode(n) {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: n }, () => abc[crypto.randomInt(abc.length)]).join('');
}

const DUMMY = await hashPassword('x');
const fails = new Map();
const WINDOW = 15 * 60e3;
// Counted before the password is checked, so guesses sent at the same moment cannot slip past.
const attempt = (k, max) => {
  let f = fails.get(k);
  if (!f || f.until <= Date.now()) fails.set(k, f = { n: 0, until: Date.now() + WINDOW });
  return ++f.n <= max;
};
const forgive = (k) => { const f = fails.get(k); if (f && --f.n <= 0) fails.delete(k); };
const TOO_MANY = { error: 'Too many attempts. Try again in 15 minutes.' };
setInterval(() => {
  for (const [k, f] of fails) if (f.until < Date.now()) fails.delete(k);
  q('DELETE FROM sessions WHERE expires_at < now()').catch(() => {});
}, WINDOW).unref();

const cookieOf = (req) => /(?:^|;\s*)pc_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, eventId: u.event_id ?? null });

export async function login(req, res) {
  const username = String(req.body?.username ?? '').replace(/\0/g, '').trim().toLowerCase().slice(0, 64);
  const password = String(req.body?.password ?? '');
  const ipKey = `ip:${req.ip}`, userKey = `u:${req.ip}:${username}`;
  if (!attempt(ipKey, 60) || !attempt(userKey, 8)) return res.status(429).json(TOO_MANY);
  const u = await one(
    'SELECT u.*, e.id event_id FROM users u LEFT JOIN events e ON e.user_id = u.id WHERE username = $1', [username]);
  const ok = await checkPassword(password, u?.password_hash ?? DUMMY);
  if (!u || !ok) return res.status(401).json({ error: 'That username and password don’t match.' });
  if (!u.active) return res.status(403).json({ error: 'This login is paused. Please contact your organiser.' });
  fails.delete(userKey); forgive(ipKey);
  const token = crypto.randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions VALUES ($1, $2, now() + make_interval(days => $3))`, [sha(token), u.id, DAYS]);
  await q('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  res.cookie('pc_session', token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: DAYS * 864e5, path: '/',
  });
  res.json(publicUser(u));
}

export async function logout(req, res) {
  const t = cookieOf(req);
  if (t) await q('DELETE FROM sessions WHERE token_hash = $1', [sha(t)]);
  res.clearCookie('pc_session', { path: '/' }).json({ ok: true });
}

export async function requireUser(req, res, next) {
  const t = cookieOf(req);
  const u = t && await one(`
    SELECT u.*, e.id event_id FROM sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN events e ON e.user_id = u.id
    WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(t)]);
  if (!u) return res.status(401).json({ error: 'Please sign in.' });
  req.user = u;
  req.sessionHash = sha(t);
  next();
}
export const requireAdmin = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admins only.' });

export const me = (req, res) => res.json(publicUser(req.user));

export async function changePassword(req, res) {
  const { current, next } = req.body ?? {};
  if (String(next ?? '').length < 8) return res.status(400).json({ error: 'Use at least 8 characters.' });
  const key = `pw:${req.user.id}`;
  if (!attempt(key, 8)) return res.status(429).json(TOO_MANY);
  if (!(await checkPassword(String(current ?? ''), req.user.password_hash)))
    return res.status(400).json({ error: 'Your current password is not right.' });
  fails.delete(key);
  await q('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(String(next)), req.user.id]);
  await q('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [req.user.id, req.sessionHash]);
  res.json({ ok: true });
}
