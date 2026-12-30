import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, guestLink } from './api.js';
import { useTheme, useTitle } from './ui.jsx';
import { Loading } from './main.jsx';
import { makeQr } from './Studio.jsx';

// Only counts that fill the screen without gaps; the other photos rotate through.
const grid = (r, c) => `repeat(${r}, 1fr) / repeat(${c}, 1fr)`;
const GRIDS = { 1: grid(1, 1), 2: grid(1, 2), 3: grid(1, 3), 4: grid(2, 2), 6: grid(2, 3), 8: grid(2, 4), 12: grid(3, 4), 15: grid(4, 6) };

/** For the projector: a full-screen collage that reshuffles, and gives each new photo its moment. */
export default function Wall({ id }) {
  const [event, setEvent] = useState(), [photos, setPhotos] = useState([]), [error, setError] = useState(''), [turn, setTurn] = useState(0), [star, setStar] = useState(null);
  const seen = useRef(null), fresh = useRef([]), qr = useRef();
  useTheme(event?.theme); useTitle(event?.title);
  useEffect(() => {
    const load = async () => {
      try {
        const [e, l] = await Promise.all([api(`/events/${id}`), api(`/events/${id}/photos?limit=120`)]);
        const list = l.filter((p) => !p.hidden);
        if (seen.current) fresh.current.push(...list.filter((p) => !seen.current.has(p.id)).reverse());
        seen.current = new Set([...(seen.current ?? []), ...list.map((p) => p.id)]);
        fresh.current = fresh.current.filter((p) => list.some((x) => x.id === p.id)).slice(-12);
        setEvent(e); setPhotos(list); setError('');
      } catch (x) { setError(x.message); }
    };
    load();
    const t = setInterval(load, 6e3);
    let lock;
    const awake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => {}); };
    awake(); document.addEventListener('visibilitychange', awake);
    return () => { clearInterval(t); lock?.release(); document.removeEventListener('visibilitychange', awake); };
  }, [id]);
  useEffect(() => {
    const t = setInterval(() => { const next = fresh.current.shift(); setStar(next ?? null); if (!next) setTurn((n) => n + 1); }, 5e3);
    return () => clearInterval(t);
  }, []);
  const link = event && guestLink(event);
  useEffect(() => { if (link && qr.current) { qr.current.replaceChildren(); makeQr(link, 480).append(qr.current); } }, [link]);
  if (!event) return error ? <main className="notice"><p>{error}</p></main> : <Loading />;
  // One tile changes per turn, so the wall breathes without ever jumping.
  const slots = Object.keys(GRIDS).map(Number).findLast((n) => n <= photos.length) ?? 0, cells = [];
  for (let i = 0; i < slots; i++) cells.push(photos[(i + Math.floor((turn + slots - 1 - i) / slots) * slots) % photos.length]);
  return (
    <main className="wall" onDoubleClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}>
      <div className={`wall-grid ${slots === 15 ? 'full' : ''}`} style={{ gridTemplate: GRIDS[slots] }}>{cells.map((p, i) => (
        <div key={i} className={`w${i}`}><AnimatePresence>
          <motion.img key={p.id} src={`/img/${p.key}/view`} alt="" initial={{ opacity: 0, scale: 1.12 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.6, ease: [0.2, 0.7, 0.2, 1] }} />
        </AnimatePresence></div>))}</div>
      {!slots && <div className="notice"><h1><em>{event.title}</em></h1><p>Scan the code. The first photo opens the wall.</p></div>}
      <AnimatePresence>{star && (
        <motion.figure key={star.id} className="star" initial={{ opacity: 0, scale: 0.6, rotate: -5 }} animate={{ opacity: 1, scale: 1, rotate: -1.5 }} exit={{ opacity: 0, scale: 0.5 }} transition={{ type: 'spring', bounce: 0.3, duration: 1 }}>
          <img src={`/img/${star.key}/view`} alt="" />{star.name && <figcaption>{star.name}</figcaption>}
        </motion.figure>)}</AnimatePresence>
      <aside className="wall-card glass"><div ref={qr} className="qr" /><div><h1><em>{event.title}</em></h1><p>Scan to add your photo</p></div></aside>
    </main>
  );
}
