import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, copy, size } from './api.js';
import { Button, Confirm, Field, Meter, Sheet, Toggle, useToast } from './ui.jsx';

const GB = 2 ** 30;
export default function AdminControls({ event, update, reload }) {
  const [f, setF] = useState({ gb: event.quota_bytes / GB, max: event.max_per_guest, closes: event.closes_on ?? '' });
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState(null), [creds, setCreds] = useState(null), [uid, setUid] = useState(null);
  const toast = useToast(), nav = useNavigate();
  useEffect(() => { api('/admin/overview').then((o) => setUid(o.users.find((u) => u.event_id === event.id)?.id), () => {}); }, [event.id]);
  return (
    <section className="columns">
      <form className="panel glass" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try { await update({ quota_bytes: Number(f.gb) * GB, max_per_guest: Number(f.max), closes_on: f.closes || null }); toast('Limits saved'); } catch (x) { toast(x.message, true); }
        setBusy(false);
      }}>
        <h2>Limits <small>admin only</small></h2>
        <div className="usage"><Meter used={event.used_bytes} total={event.quota_bytes} /><span>{size(event.used_bytes)} used</span></div>
        <Field label="Storage limit (GB)" type="number" min="0" max="1000" step="any" required value={f.gb} onChange={(e) => setF({ ...f, gb: e.target.value })} />
        <Field label="Photos per guest" type="number" min="0" max="10000" hint="0 means no limit." required value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} />
        <Field label="Last day for uploads" type="date" hint="Leave empty to keep it open." value={f.closes} onChange={(e) => setF({ ...f, closes: e.target.value })} />
        <Button kind="solid" type="submit" busy={busy}>Save limits</Button>
      </form>
      <div className="panel glass">
        <h2>Login <small>@{event.username}</small></h2>
        <Toggle label="Login and QR active" hint="Off: they can’t sign in and guests can’t open the link. Photos are kept." checked={event.active}
          onChange={async (active) => { try { await api(`/admin/users/${uid}`, { method: 'PATCH', body: { active } }); reload(); } catch (e) { toast(e.message, true); } }} />
        <Button disabled={!uid} onClick={() => setAsk('reset')}>Reset password</Button>
        <Button kind="danger" icon="trash" disabled={!uid} onClick={() => setAsk('delete')}>Delete user and photos</Button>
      </div>
      {ask === 'reset' && <Confirm title="Reset password?" body={`@${event.username} is signed out everywhere and gets a new password.`} action="Reset" onClose={() => setAsk(null)}
        onConfirm={async () => setCreds(await api(`/admin/users/${uid}/password`, { method: 'POST' }))} />}
      {ask === 'delete' && <Confirm title={`Delete @${event.username}?`} word={event.username} action="Delete forever" onClose={() => setAsk(null)}
        body={`This deletes the login and all ${event.photos} photos, including the originals. Download them first if anyone still needs them. This can’t be undone.`}
        onConfirm={async () => { await api(`/admin/users/${uid}`, { method: 'DELETE' }); toast('User deleted'); nav('/admin'); }} />}
      {creds && <Credentials {...creds} onClose={() => setCreds(null)} />}
    </section>
  );
}
export function Credentials({ username, password, onClose, children }) {
  const toast = useToast(), url = `${location.origin}/login`;
  return (
    <Sheet title="Login details" onClose={onClose}>
      <p>Send these to the couple. The password is only shown now.</p>
      <dl className="creds"><dt>Link</dt><dd>{url}</dd><dt>Username</dt><dd>{username}</dd><dt>Password</dt><dd>{password}</dd></dl>
      <div className="actions">{children}<Button kind="solid" icon="copy" onClick={async () => toast(await copy(`${url}\nUsername: ${username}\nPassword: ${password}`) ? 'Copied' : 'Select the text to copy it')}>Copy all</Button></div>
    </Sheet>
  );
}
