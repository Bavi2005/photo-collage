import pg from 'pg';

pg.types.setTypeParser(20, Number); // bigint -> number (byte counts stay far below 2^53)
pg.types.setTypeParser(1082, (v) => v); // date -> 'YYYY-MM-DD'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
pool.on('error', (e) => console.error('pg pool:', e.message));

export const q = async (text, params) => (await pool.query(text, params)).rows;
export const one = async (text, params) => (await q(text, params))[0];

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(async (t, p) => (await c.query(t, p)).rows);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const migrate = () => pool.query(`
  CREATE TABLE IF NOT EXISTS users (
    id serial PRIMARY KEY,
    username text NOT NULL UNIQUE CHECK (username = lower(username)),
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin','host')),
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id serial PRIMARY KEY,
    user_id int NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE,
    code text NOT NULL UNIQUE,
    title text NOT NULL,
    event_date date,
    message text NOT NULL DEFAULT '',
    theme text NOT NULL DEFAULT 'pearl',
    quota_bytes bigint NOT NULL CHECK (quota_bytes >= 0),
    used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
    uploads_open boolean NOT NULL DEFAULT true,
    gallery_open boolean NOT NULL DEFAULT true,
    max_per_guest int NOT NULL DEFAULT 0,
    closes_on date
  );
  CREATE TABLE IF NOT EXISTS photos (
    id bigserial PRIMARY KEY,
    event_id int NOT NULL REFERENCES events ON DELETE CASCADE,
    key uuid NOT NULL UNIQUE,
    guest_hash text NOT NULL,
    guest_name text NOT NULL DEFAULT '',
    ext text NOT NULL,
    width int NOT NULL,
    height int NOT NULL,
    bytes bigint NOT NULL,
    favourite boolean NOT NULL DEFAULT false,
    hidden boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS photos_event ON photos (event_id, id DESC);
  CREATE INDEX IF NOT EXISTS photos_guest ON photos (event_id, guest_hash);
  ALTER TABLE photos ADD COLUMN IF NOT EXISTS upload_id uuid;
  CREATE UNIQUE INDEX IF NOT EXISTS photos_upload ON photos (event_id, guest_hash, upload_id);
  CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL);
  CREATE TABLE IF NOT EXISTS audit (
    id bigserial PRIMARY KEY,
    actor text NOT NULL,
    action text NOT NULL,
    at timestamptz NOT NULL DEFAULT now()
  );
`);
