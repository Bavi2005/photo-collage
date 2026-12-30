import { useState } from 'react';
import { motion } from 'motion/react';
import { api } from './api.js';
import { Button, Field, Mark, useTheme, useTitle } from './ui.jsx';

// A mosaic that keeps rearranging itself: the product, before there are any photos to show.
const SET = [[1, 1, 2, 3], [3, 1, 2, 2], [5, 1, 1, 2], [3, 3, 1, 2], [4, 3, 2, 3], [1, 4, 2, 2], [3, 5, 1, 1], [1, 6, 1, 1], [2, 6, 3, 1], [5, 6, 1, 1]];
const TILES = [...SET, ...SET.map(([x, y, w, h]) => [x + 5, 7 - y - h + 1, w, h])];

export default function Login({ admin, onLogin }) {
  useTheme('midnight');
  useTitle(admin ? 'Admin · Collage' : 'Sign in · Collage');
  const [form, setForm] = useState({ username: '', password: '' }), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <main className="login">
      <div className="login-tiles" aria-hidden="true">
        {TILES.map(([x, y, w, h], i) => (
          <motion.i key={i} style={{ gridArea: `${y} / ${x} / span ${h} / span ${w}`, '--n': i }}
            initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: (i % 10) * 0.07, type: 'spring', bounce: 0.2, duration: 1.4 }} />
        ))}
      </div>
      <motion.form className="glass login-card" initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', bounce: 0.2, duration: 0.9 }}
        onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError('');
          try { onLogin(await api('/login', { method: 'POST', body: form })); } catch (x) { setError(x.message); setBusy(false); }
        }}>
        <Mark />
        <h1>{admin ? 'Admin' : <>Every guest,<br /><em>every angle.</em></>}</h1>
        <Field label="Username" value={form.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" spellCheck="false" required autoFocus />
        <Field label="Password" type="password" value={form.password} onChange={set('password')} autoComplete="current-password" required />
        {error && <p className="error" role="alert">{error}</p>}
        <Button kind="solid" type="submit" busy={busy}>Sign in</Button>
      </motion.form>
    </main>
  );
}
