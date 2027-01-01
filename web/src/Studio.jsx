import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import QRCodeStyling from 'qr-code-styling';
import { api, copy, day, guestLink, plural, save, size } from './api.js';
import { drawCollage, drawPoster } from './collage.js';
import { Button, Confirm, Field, Icon, Lightbox, Mark, Meter, Mosaic, Sheet, Tabs, Toggle, useTheme, useTitle, useToast } from './ui.jsx';
import { Loading, useSession } from './main.jsx';
import AdminControls from './AdminControls.jsx';

export default function Studio({ id }) {
  const { user, signOut } = useSession();
  const admin = user.role === 'admin';
  const [event, setEvent] = useState(), [error, setError] = useState(''), [tab, setTab] = useState('photos');
  useTheme(event?.theme);
  useTitle(event?.title);
  const load = useCallback(() => api(`/events/${id}`).then((e) => { setEvent(e); setError(''); }, (e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const update = async (body) => setEvent(await api(`/events/${id}`, { method: 'PATCH', body }));
  // Once it is on screen, a dropped connection must not take it away: the next refresh catches up.
  if (error && !event) return <main className="notice"><h1><em>Hmm.</em></h1><p>{error}</p><Button onClick={load} icon="retry">Try again</Button></main>;
  if (!event) return <Loading />;
  const tabs = [['photos', 'Photos', 'photos'], ['qr', 'QR code', 'qr'], ['collage', 'Collage', 'collage'], ['settings', admin ? 'Controls' : 'Settings', 'sliders']];
  return (
    <main className="page">
      <nav className="top">
        {admin ? <Link className="btn glass" to="/admin"><Icon name="left" />All users</Link> : <Mark />}
        <span className="grow" />
        <a className="btn glass" href={`/wall/${event.id}`} target="_blank" rel="noreferrer"><Icon name="play" />Live wall</a>
        {!admin && <Button icon="out" aria-label="Sign out" onClick={signOut} />}
      </nav>
      <header className="title">
        <h1 className={event.title.length > 24 ? 'long' : ''}><em>{event.title}</em></h1>
        <p>{[admin && `@${event.username}`, day(event.event_date), plural(event.photos, 'photo'), plural(event.guests, 'guest'), !event.open && 'Uploads closed'].filter(Boolean).join('  ·  ')}</p>
        <div className="usage"><Meter used={event.used_bytes} total={event.quota_bytes} /><span>{size(event.used_bytes)} of {size(event.quota_bytes)}</span></div>
      </header>
      <Tabs id="studio" className="float" tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'photos' && <Photos event={event} reload={load} toQr={() => setTab('qr')} />}
      {tab === 'qr' && <Qr event={event} admin={admin} />}
      {tab === 'collage' && <Collage event={event} />}
      {tab === 'settings' && <><Settings event={event} update={update} own={!admin} />{admin && <AdminControls event={event} update={update} reload={load} />}</>}
    </main>
  );
}

function Photos({ event, reload, toQr }) {
  const [photos, setPhotos] = useState(null), [more, setMore] = useState(false), [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null), [picked, setPicked] = useState(null), [deleting, setDeleting] = useState(null);
  const toast = useToast(), base = `/events/${event.id}/photos`, live = useRef(filter);
  live.current = filter;
  const load = useCallback(async (before, quiet) => {
    const list = await api(`${base}?filter=${filter}${before ? `&before=${before}` : ''}`).catch((e) => { if (!quiet) toast(e.message, true); });
    if (!list || live.current !== filter) return;
    setPhotos((prev) => {
      if (before) { setMore(list.length === 60); return [...prev, ...list]; }
      if (!prev?.length || list.length < 60) { setMore(list.length === 60); return list; }
      return [...list, ...prev.filter((p) => p.id < list.at(-1).id)];
    });
  }, [base, filter, toast]);
  useEffect(() => {
    setPhotos(null); setPicked(null); load();
    const t = setInterval(() => { if (!document.hidden) { load(undefined, true); reload(); } }, 10e3);
    return () => clearInterval(t);
  }, [load, reload]);

  const mark = async (ids, v) => {
    try {
      await api(base, { method: 'PATCH', body: { ids, ...v } });
      setPhotos((l) => l.map((p) => (ids.includes(p.id) ? { ...p, ...v } : p)));
      return true;
    } catch (e) { toast(e.message, true); }
  };
  const remove = async (ids) => {
    for (let i = 0; i < ids.length; i += 1000) await api(`${base}/delete`, { method: 'POST', body: { ids: ids.slice(i, i + 1000) } });
    setPhotos((l) => l.filter((p) => !ids.includes(p.id)));
    setPicked(null); reload();
    toast(`${plural(ids.length, 'photo')} deleted`);
  };
  const pick = (id) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const ids = picked ? [...picked] : [];
  return (
    <section>
      <div className="bar">
        <Tabs id="filter" className="small" tabs={[['all', 'All'], ['favourites', 'Favourites'], ['hidden', 'Hidden']]} value={filter} onChange={setFilter} />
        <span className="grow" />
        {photos?.length > 0 && <Button onClick={() => setPicked(picked ? null : new Set())}>{picked ? 'Done' : 'Select'}</Button>}
        {event.photos > 0 && filter !== 'hidden' && <a className="btn solid" href={`/api/events/${event.id}/zip${filter === 'favourites' ? '?filter=favourites' : ''}`} download><Icon name="download" />{filter === 'favourites' ? 'Download favourites' : 'Download all'}</a>}
      </div>
      {!photos ? <Loading /> : photos.length ? <Mosaic photos={photos} onOpen={setOpen} selected={picked} onSelect={pick} min={190} />
        : <div className="empty"><div className="ghosts" aria-hidden="true"><i /><i /><i /><i /><i /></div>
          {filter === 'all' ? <><p>Photos land here the moment a guest takes one.</p><Button kind="solid" icon="qr" onClick={toQr}>Get your QR code</Button></>
            : <p>{filter === 'hidden' ? 'Nothing hidden. Hidden photos stay out of the guest gallery and live wall.' : 'Tap the heart on a photo to keep it here.'}</p>}</div>}
      {more && <div className="center"><Button onClick={() => load(photos.at(-1).id)}>Show more</Button></div>}
      {picked && (
        <div className="selbar glass"><b>{ids.length} selected</b>
          <Button icon="heart" aria-label="Favourite" disabled={!ids.length} onClick={async () => { if (await mark(ids, { favourite: true })) { toast('Added to favourites'); setPicked(null); } }} />
          <Button icon="hide" aria-label="Hide from guests" disabled={!ids.length} onClick={async () => { if (await mark(ids, { hidden: true })) { toast('Hidden from guests'); setPicked(null); } }} />
          <Button icon="trash" aria-label="Delete" disabled={!ids.length} onClick={() => setDeleting(ids)} /></div>
      )}
      {open !== null && photos?.[open] && <Lightbox photos={photos} index={open} setIndex={setOpen} onClose={() => setOpen(null)} actions={(p) => <>
        <Button icon="heart" className={p.favourite ? 'on' : ''} aria-pressed={p.favourite} aria-label="Favourite" onClick={() => mark([p.id], { favourite: !p.favourite })} />
        <Button icon={p.hidden ? 'show' : 'hide'} aria-label={p.hidden ? 'Show to guests' : 'Hide from guests'} onClick={async () => { if (await mark([p.id], { hidden: !p.hidden })) toast(p.hidden ? 'Visible to guests' : 'Hidden from guests'); }} />
        <a className="btn glass round" href={`/img/${p.key}/orig`} download aria-label="Download original"><Icon name="download" /></a>
        <Button icon="trash" aria-label="Delete" onClick={() => { setOpen(null); setDeleting([p.id]); }} /></>} />}
      {deleting && <Confirm title={`Delete ${plural(deleting.length, 'photo')}?`} body="The originals are deleted too. This can’t be undone." action="Delete" onConfirm={() => remove(deleting)} onClose={() => setDeleting(null)} />}
    </section>
  );
}

export const makeQr = (data, px) => new QRCodeStyling({
  width: px, height: px, type: 'canvas', data, margin: 0, qrOptions: { errorCorrectionLevel: 'Q' },
  dotsOptions: { type: 'rounded', color: '#14110f' }, cornersSquareOptions: { type: 'extra-rounded', color: '#14110f' }, cornersDotOptions: { type: 'dot', color: '#14110f' }, backgroundOptions: { color: '#ffffff' },
});
function Qr({ event, admin }) {
  const canvas = useRef(), toast = useToast(), link = guestLink(event);
  useEffect(() => {
    makeQr(link, 1200).getRawData('png').then((qr) => canvas.current && drawPoster(canvas.current, { qr, title: event.title, date: day(event.event_date), theme: event.theme }))
      .catch(() => toast('Could not draw the QR card. Reload to try again.', true));
  }, [link, event.title, event.event_date, event.theme, toast]);
  const name = event.title.replace(/[^\p{L}\p{N} &-]/gu, '').trim() || 'collage';
  return (
    <section className="split">
      <canvas ref={canvas} className="poster" role="img" aria-label={`QR card for ${event.title}`} />
      <div className="panel glass">
        <h2>Put this on every table</h2>
        <p>Guests scan it with their normal camera. There’s nothing to install and no account to make.</p>
        <Button kind="solid" icon="download" onClick={() => canvas.current.toBlob((b) => save(b, `${name} QR card.png`))}>Download printable card</Button>
        <Button icon="qr" onClick={async () => save(await makeQr(link, 2000).getRawData('png'), `${name} QR.png`)}>Download QR only</Button>
        <Button icon="copy" onClick={async () => toast(await copy(link) ? 'Link copied' : link)}>Copy guest link</Button>
        <a className="link" href={link} target="_blank" rel="noreferrer">{link}</a>
        {admin && !event.public_url && <p className="warn">No public address is set, so this QR uses the address you’re on now. Set it in Admin settings before anything is printed.</p>}
      </div>
    </section>
  );
}

function Collage({ event }) {
  const [opt, setOpt] = useState({ layout: 'mosaic', shape: 'portrait', source: event.favourites ? 'favourites' : 'all', title: true, seed: 7 });
  const [photos, setPhotos] = useState(null), [busy, setBusy] = useState(true);
  const canvas = useRef(), toast = useToast(), set = (v) => setOpt((o) => ({ ...o, ...v }));
  useEffect(() => { setPhotos(null); api(`/events/${event.id}/photos?limit=150&filter=${opt.source}`).then((l) => setPhotos(l.filter((p) => !p.hidden)), (e) => toast(e.message, true)); }, [event.id, opt.source, toast]);
  const args = { photos, ...opt, theme: event.theme, title: opt.title && event.title, date: opt.title && day(event.event_date) };
  useEffect(() => {
    if (!photos?.length) return;
    let live = true;
    const off = document.createElement('canvas');
    setBusy(true);
    drawCollage(off, { ...args, scale: 0.45 }).then(() => {
      if (!live || !canvas.current) return;
      canvas.current.width = off.width; canvas.current.height = off.height;
      canvas.current.getContext('2d').drawImage(off, 0, 0);
    }).catch((e) => live && toast(e.message, true)).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [photos, opt, event.theme, event.title, event.event_date]);
  const [saving, setSaving] = useState(false);
  if (photos && !photos.length) return <div className="empty"><div className="ghosts" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>{opt.source === 'favourites' ? 'No favourites yet.' : 'Your collage appears here once there are photos.'}</p>{opt.source === 'favourites' && <Button onClick={() => set({ source: 'all' })}>Use all photos</Button>}</div>;
  return (
    <section className="split">
      <div className={`stage ${busy ? 'busy' : ''}`}><canvas ref={canvas} className="art" role="img" aria-label="Collage preview" /></div>
      <div className="panel glass">
        <h2>Your collage</h2>
        <Tabs id="lay" className="small" tabs={[['mosaic', 'Mosaic'], ['heart', 'Heart'], ['polaroid', 'Polaroids']]} value={opt.layout} onChange={(layout) => set({ layout })} />
        <Tabs id="shape" className="small" tabs={[['portrait', 'Portrait'], ['square', 'Square'], ['landscape', 'Wide']]} value={opt.shape} onChange={(shape) => set({ shape })} />
        <Tabs id="src" className="small" tabs={[['all', 'All photos'], ['favourites', 'Favourites']]} value={opt.source} onChange={(source) => set({ source })} />
        <Toggle label="Names and date" checked={opt.title} onChange={(title) => set({ title })} />
        {photos?.length === 150 && <p className="fine">Using the 150 newest. Pick favourites to choose exactly which ones.</p>}
        <Button icon="shuffle" onClick={() => set({ seed: Math.floor(Math.random() * 1e9) })}>Shuffle</Button>
        <Button kind="solid" icon="download" busy={saving} disabled={!photos} onClick={async () => {
          setSaving(true);
          try {
            const c = document.createElement('canvas');
            await drawCollage(c, args);
            const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.93));
            if (!blob) throw new Error('This device ran out of memory. Try a computer.');
            save(blob, `${event.title} collage.jpg`);
          } catch (e) { toast(e.message, true); }
          setSaving(false);
        }}>Download print quality</Button>
      </div>
    </section>
  );
}

const THEMES = [['pearl', 'Pearl'], ['midnight', 'Midnight'], ['rose', 'Rose'], ['emerald', 'Emerald']];
export const ThemePicker = ({ value, onChange }) => (
  <div className="themes" role="radiogroup" aria-label="Theme">{THEMES.map(([k, l]) => (
    <button key={k} type="button" role="radio" aria-checked={k === value} data-theme={k} onClick={() => onChange(k)}><i />{l}</button>))}</div>
);
function Settings({ event, update, own }) {
  const [f, setF] = useState({ title: event.title, event_date: event.event_date ?? '', message: event.message }), [busy, setBusy] = useState(false), [pw, setPw] = useState(false);
  const toast = useToast();
  const now = async (v) => { try { await update(v); } catch (e) { toast(e.message, true); } };
  return (
    <section className="columns">
      <form className="panel glass" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await update({ ...f, event_date: f.event_date || null }); toast('Saved'); } catch (x) { toast(x.message, true); } setBusy(false); }}>
        <h2>What guests see</h2>
        <Field label="Names" value={f.title} maxLength={80} required placeholder="Aisha & Daniel" onChange={(e) => setF({ ...f, title: e.target.value })} />
        <Field label="Date" type="date" value={f.event_date} onChange={(e) => setF({ ...f, event_date: e.target.value })} />
        <Field label="Message" rows={3} maxLength={240} value={f.message} placeholder="Take a photo. It becomes part of the collage." onChange={(e) => setF({ ...f, message: e.target.value })} />
        <Button kind="solid" type="submit" busy={busy}>Save</Button>
      </form>
      <div className="panel glass">
        <h2>Look and access</h2>
        <ThemePicker value={event.theme} onChange={(theme) => now({ theme })} />
        <Toggle label="Accept new photos" checked={event.uploads_open} onChange={(v) => now({ uploads_open: v })} />
        <Toggle label="Guests see everyone’s photos" hint="Off: each guest only sees their own." checked={event.gallery_open} onChange={(v) => now({ gallery_open: v })} />
        {own && <Button onClick={() => setPw(true)}>Change password</Button>}
      </div>
      {pw && <PasswordSheet onClose={() => setPw(false)} />}
    </section>
  );
}
export function PasswordSheet({ onClose }) {
  const [f, setF] = useState({ current: '', next: '' }), [busy, setBusy] = useState(false), toast = useToast();
  return (
    <Sheet title="Change password" onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await api('/me/password', { method: 'POST', body: f }); toast('Password changed'); onClose(); } catch (x) { toast(x.message, true); setBusy(false); } }}>
        <Field label="Current password" type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} />
        <Field label="New password" type="password" autoComplete="new-password" minLength={8} hint="At least 8 characters. Other devices are signed out." required value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
        <div className="actions"><Button kind="solid" type="submit" busy={busy}>Change password</Button></div>
      </form>
    </Sheet>
  );
}
