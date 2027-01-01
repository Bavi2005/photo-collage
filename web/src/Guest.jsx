import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { api, day, guestId, plural, storage, upload, uuid } from './api.js';
import { Button, Confirm, Icon, Lightbox, Mosaic, useTheme, useTitle, useToast } from './ui.jsx';

export default function Guest() {
  const { code } = useParams();
  const headers = { 'X-Guest': guestId() };
  const [event, setEvent] = useState(), [error, setError] = useState('');
  const [photos, setPhotos] = useState([]), [more, setMore] = useState(false), [open, setOpen] = useState(null), [removing, setRemoving] = useState(null);
  const [name, setName] = useState(storage.get('pc_name') || '');
  const [queue, setQueue] = useState([]);
  const cam = useRef(), lib = useRef(), running = useRef(0), waiting = useRef([]), nameRef = useRef(name);
  const toast = useToast();
  nameRef.current = name;
  useTheme(event?.theme ?? 'pearl');
  useTitle(event?.title);

  const loadEvent = useCallback(() => api(`/g/${code}`, { headers }).then((e) => { setEvent(e); setError(''); }, (e) => setError(e.message)), [code]);
  const loadPhotos = useCallback(async (before) => {
    const list = await api(`/g/${code}/photos${before ? `?before=${before}` : ''}`, { headers }).catch(() => null);
    if (!list) return;
    if (before) { setPhotos((p) => [...p, ...list]); setMore(list.length === 60); return; }
    setPhotos((prev) => {
      if (!prev.length || list.length < 60) { setMore(list.length === 60); return list; }
      const oldest = list.at(-1).id; // refresh the newest page, keep older ones already loaded
      return [...list, ...prev.filter((p) => p.id < oldest)];
    });
  }, [code]);
  useEffect(() => {
    loadEvent(); loadPhotos();
    const t = setInterval(() => { if (!document.hidden) { loadPhotos(); loadEvent(); } }, 12e3);
    return () => clearInterval(t);
  }, [loadEvent, loadPhotos]);

  const busy = queue.some((j) => !j.error);
  useEffect(() => {
    if (!busy) return;
    const warn = (e) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [busy]);

  const patch = (id, v) => setQueue((q) => q.map((j) => (j.id === id ? { ...j, ...v } : j)));
  const pump = () => {
    while (running.current < 2 && waiting.current.length) {
      const job = waiting.current.shift();
      running.current++;
      upload(code, job.file, nameRef.current.trim(), (f) => patch(job.id, { f }), job.id).then((p) => {
        setPhotos((l) => (l.some((x) => x.id === p.id) ? l : [p, ...l]));
        setQueue((q) => q.filter((j) => j.id !== job.id));
        setTimeout(() => URL.revokeObjectURL(job.url), 2000);
        setEvent((e) => ({ ...e, mine: e.mine + 1 }));
        navigator.vibrate?.(12);
      }, (e) => { patch(job.id, { error: e.message }); toast(e.message, true); }).finally(() => { running.current--; pump(); });
    }
  };
  const add = (e) => {
    let files = [...e.target.files];
    e.target.value = '';
    const big = files.filter((f) => f.size > event.maxFileMb * 2 ** 20);
    if (big.length) { toast(`${plural(big.length, 'photo')} over ${event.maxFileMb} MB skipped.`, true); files = files.filter((f) => !big.includes(f)); }
    const jobs = files.map((file) => ({ id: uuid(), file, url: URL.createObjectURL(file), f: 0 }));
    setQueue((q) => [...q, ...jobs]);
    waiting.current.push(...jobs);
    pump();
  };
  const retry = (job) => { patch(job.id, { error: null, f: 0 }); waiting.current.push(job); pump(); };

  if (error && !event) return <main className="notice"><h1><em>Hmm.</em></h1><p>{error}</p><Button onClick={loadEvent} icon="retry">Try again</Button></main>;
  if (!event) return <div className="loading"><span className="spin" /></div>;
  const left = event.maxPerGuest ? Math.max(0, event.maxPerGuest - event.mine) : Infinity;
  const canUpload = event.open && !event.full && left > 0;
  const [first, second] = splitNames(event.title);

  return (
    <main className="guest">
      <header className="hero">
        {event.date && <motion.p className="date" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }}>{day(event.date)}</motion.p>}
        <h1 className={event.title.length > 24 ? 'long' : ''}>
          <motion.span initial={{ opacity: 0, y: 24, filter: 'blur(12px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}>{first}</motion.span>
          {second && <motion.span initial={{ opacity: 0, y: 24, filter: 'blur(12px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ delay: 0.15, duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}><em>&amp;</em> {second}</motion.span>}
        </h1>
        <p className="message">{event.message || 'Take a photo. It becomes part of the collage.'}</p>
        {canUpload && <input className="name glass" value={name} maxLength={60} placeholder="Your name (optional)" aria-label="Your name (optional)" autoComplete="name"
          onChange={(e) => { setName(e.target.value); storage.set('pc_name', e.target.value); }} />}
      </header>

      {photos.length > 0
        ? <Mosaic photos={photos} onOpen={setOpen} min={150} />
        : <div className="empty"><div className="ghosts" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>{canUpload ? 'No photos yet. Yours could be the first.' : 'No photos here yet.'}</p></div>}
      {!event.gallery && photos.length > 0 && <p className="fine">You’re seeing your own photos. The rest are a surprise for later.</p>}
      {more && <div className="center"><Button onClick={() => loadPhotos(photos.at(-1).id)}>Show more</Button></div>}

      <AnimatePresence>
        {queue.length > 0 && (
          <motion.div className="tray glass" initial={{ y: 60, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }}>
            {queue.map((j) => (
              <button key={j.id} type="button" disabled={!j.error} onClick={() => retry(j)} className={j.error ? 'failed' : ''} aria-label={j.error ? `Retry. ${j.error}` : `Uploading ${Math.round(j.f * 100)}%`}>
                <img src={j.url} alt="" />
                {j.error ? <Icon name="retry" /> : <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" pathLength="100" strokeDasharray={`${Math.max(3, j.f * 100)} 100`} className={j.f >= 1 ? 'developing' : ''} /></svg>}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {canUpload ? (
        <motion.nav className="dock" initial={{ y: 140 }} animate={{ y: 0 }} transition={{ delay: 0.3, type: 'spring', bounce: 0.3, duration: 0.9 }}>
          <Button icon="photos" aria-label="Choose from your photos" onClick={() => lib.current.click()} />
          <button type="button" className="shutter glass bend" aria-label="Take a photo" onClick={() => cam.current.click()}><span><Icon name="camera" /></span></button>
          <span className="count glass" aria-label={`${event.mine} added by you`}>{left === Infinity ? event.mine : left}<small>{left === Infinity ? 'yours' : 'left'}</small></span>
        </motion.nav>
      ) : (
        <div className="closed glass" role="status">{!event.open ? 'Uploads are closed. Thank you for being part of it.' : event.full ? 'The collage is full. Thank you for every photo.' : `That’s all ${event.maxPerGuest} of your photos. Thank you!`}</div>
      )}
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={add} />
      <input ref={lib} type="file" accept="image/*" multiple hidden onChange={add} />

      {open !== null && photos[open] && <Lightbox photos={photos} index={open} setIndex={setOpen} onClose={() => setOpen(null)}
        actions={photos[open].mine ? (p) => <Button icon="trash" onClick={() => { setRemoving(p); setOpen(null); }}>Remove my photo</Button> : null} />}
      {removing && <Confirm title="Remove your photo?" body="It will be deleted from the collage for everyone. This can’t be undone." action="Remove" onClose={() => setRemoving(null)}
        onConfirm={async () => {
          await api(`/g/${code}/photos/${removing.id}`, { method: 'DELETE', headers });
          setPhotos((l) => l.filter((p) => p.id !== removing.id));
          loadEvent();
        }} />}
    </main>
  );
}
export function splitNames(t) {
  const m = /^(.+?)\s+(?:&|and|\+)\s+(.+)$/i.exec(t);
  return m ? [m[1], m[2]] : [t];
}
