import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, day, plural, size, when } from './api.js';
import { Button, Field, Mark, Meter, Sheet, useTheme, useTitle, useToast } from './ui.jsx';
import { Loading, useSession } from './main.jsx';
import { Credentials } from './AdminControls.jsx';
import { PasswordSheet, ThemePicker } from './Studio.jsx';

const GB = 2 ** 30;
export default function Admin() {
  useTheme('midnight'); useTitle('Admin · Collage');
  const { signOut } = useSession(), toast = useToast(), nav = useNavigate();
  const [o, setO] = useState(), [sheet, setSheet] = useState(null), [creds, setCreds] = useState(null), [find, setFind] = useState('');
  const load = useCallback((quiet) => api('/admin/overview').then(setO, (e) => { if (quiet !== true) toast(e.message, true); }), [toast]);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(true); }, 15e3); return () => clearInterval(t); }, [load]);
  if (!o) return <Loading />;
  const sum = (k) => o.users.reduce((a, u) => a + u[k], 0), used = sum('used_bytes'), promised = sum('quota_bytes');
  const users = o.users.filter((u) => `${u.username} ${u.title}`.toLowerCase().includes(find.toLowerCase()));
  return (
    <main className="page">
      <nav className="top"><Mark /><span className="grow" />
        <Button icon="sliders" aria-label="Settings" onClick={() => setSheet('settings')} />
        <Button icon="out" aria-label="Sign out" onClick={signOut} />
        <Button kind="solid" icon="plus" onClick={() => setSheet('new')}>New user</Button></nav>
      <dl className="figures">
        <div><dt>Users</dt><dd>{o.users.length}</dd></div>
        <div><dt>Photos</dt><dd>{sum('photos').toLocaleString()}</dd></div>
        <div><dt>Stored</dt><dd>{size(used)}</dd></div>
        <div className={o.disk.free < 2 * GB ? 'hot' : ''}><dt>Free on server</dt><dd>{size(o.disk.free)}</dd></div>
      </dl>
      {!o.settings.public_url && <button type="button" className="warn glass" onClick={() => setSheet('settings')}>Set the public address before printing any QR codes. If it changes later, printed codes stop working.</button>}
      {promised - used > o.disk.free && <p className="warn glass">You’ve promised {size(promised)} in total, but the server only has {size(o.disk.free)} free. Lower some limits or add disk space.</p>}
      <div className="bar"><h2>Collages</h2><span className="grow" />{o.users.length > 5 && <input className="name glass" type="search" placeholder="Search" aria-label="Search users" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      {o.users.length === 0 && <div className="empty"><div className="ghosts" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>Create a login for your first couple.</p><Button kind="solid" icon="plus" onClick={() => setSheet('new')}>New user</Button></div>}
      <div className="users">{users.map((u) => (
        <Link key={u.id} to={`/admin/${u.event_id}`} className="user glass" data-theme={u.theme}>
          <div className="covers">{(u.covers ?? []).map((k) => <img key={k} src={`/img/${k}/thumb`} alt="" loading="lazy" />)}{!u.covers && <span>No photos yet</span>}</div>
          <h3>{u.title}</h3>
          <p>@{u.username}{u.event_date && ` · ${day(u.event_date)}`}</p>
          <p>{plural(u.photos, 'photo')} · {plural(u.guests, 'guest')}{!u.active ? ' · Paused' : !u.open ? ' · Uploads closed' : ''}</p>
          <div className="usage"><Meter used={u.used_bytes} total={u.quota_bytes} /><span>{size(u.used_bytes)} of {size(u.quota_bytes)}</span></div>
        </Link>))}</div>
      {o.log.length > 0 && <details className="log"><summary>Recent activity</summary><ul>{o.log.map((l) => <li key={l.id}><time>{when(l.at)}</time>{l.action}<small>{l.actor}</small></li>)}</ul></details>}
      {sheet === 'new' && <NewUser free={o.disk.free} onClose={() => setSheet(null)} onDone={(c) => { setSheet(null); setCreds(c); load(); }} />}
      {sheet === 'settings' && <ServerSettings value={o.settings} onClose={() => setSheet(null)} onSaved={load} onPassword={() => setSheet('password')} />}
      {sheet === 'password' && <PasswordSheet onClose={() => setSheet(null)} />}
      {creds && <Credentials {...creds} onClose={() => setCreds(null)}><Button icon="qr" onClick={() => nav(`/admin/${creds.eventId}`)}>Open collage</Button></Credentials>}
    </main>
  );
}
function NewUser({ free, onClose, onDone }) {
  const [f, setF] = useState({ title: '', username: '', password: '', event_date: '', gb: 2, theme: 'pearl' }), [touched, setTouched] = useState(false), [busy, setBusy] = useState(false);
  const toast = useToast(), set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const slug = (t) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  return (
    <Sheet title="New user" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try { onDone(await api('/admin/users', { method: 'POST', body: { title: f.title, username: f.username, password: f.password, event_date: f.event_date || null, theme: f.theme, quota_bytes: Number(f.gb) * GB } })); }
        catch (x) { toast(x.message, true); setBusy(false); }
      }}>
        <Field label="Names on the collage" placeholder="Aisha & Daniel" maxLength={80} required value={f.title} onChange={(e) => setF((x) => ({ ...x, title: e.target.value, username: touched ? x.username : slug(e.target.value) }))} />
        <div className="two"><Field label="Username" required autoCapitalize="none" spellCheck="false" autoComplete="off" value={f.username} onChange={(e) => { setTouched(true); set('username')(e); }} />
          <Field label="Password" minLength={8} autoComplete="off" placeholder="Generated for you" value={f.password} onChange={set('password')} /></div>
        <div className="two"><Field label="Event date" type="date" value={f.event_date} onChange={set('event_date')} />
          <Field label="Storage limit (GB)" type="number" min="0.1" max="1000" step="any" required hint={`${size(free)} free on the server`} value={f.gb} onChange={set('gb')} /></div>
        <ThemePicker value={f.theme} onChange={(theme) => setF((x) => ({ ...x, theme }))} />
        <div className="actions"><Button kind="solid" type="submit" busy={busy}>Create login</Button></div>
      </form>
    </Sheet>
  );
}
function ServerSettings({ value, onClose, onSaved, onPassword }) {
  const [f, setF] = useState(value), [busy, setBusy] = useState(false), toast = useToast();
  return (
    <Sheet title="Settings" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await api('/admin/settings', { method: 'PATCH', body: { ...f, max_file_mb: Number(f.max_file_mb) } }); toast('Saved'); onSaved(); onClose(); } catch (x) { toast(x.message, true); setBusy(false); } }}>
        <Field label="Public address" type="url" placeholder={location.origin} hint="Every QR code points here. Decide it before anything is printed." value={f.public_url} onChange={(e) => setF({ ...f, public_url: e.target.value })} />
        <Field label="Largest photo (MB)" type="number" min="1" max="100" required value={f.max_file_mb} onChange={(e) => setF({ ...f, max_file_mb: e.target.value })} />
        <div className="actions"><Button onClick={onPassword}>Change my password</Button><Button kind="solid" type="submit" busy={busy}>Save</Button></div>
      </form>
    </Sheet>
  );
}
