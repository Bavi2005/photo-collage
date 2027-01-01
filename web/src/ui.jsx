import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

const PATHS = {
  camera: 'M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1.2-1.8h6.2L16.3 6h1.2A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5zM12 16a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  photos: 'M8 4h9.5A2.5 2.5 0 0 1 20 6.5V16M6.5 8h7A2.5 2.5 0 0 1 16 10.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 4 17.5v-7A2.5 2.5 0 0 1 6.5 8zM4.5 17l3-3 5 5',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2',
  collage: 'M4 5h9v6H4zM16 5h4v10h-4zM4 14h4v5H4zM11 14h2v1h-2zM11 18h9v1h-9z',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z',
  download: 'M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14', trash: 'M5 7h14M10 4h4M7 7l.8 12h8.4L17 7M10.5 11v5M13.5 11v5',
  hide: 'M4 4l16 16M9.9 5.7A9.5 9.5 0 0 1 21 12a15 15 0 0 1-2.3 3M6.2 7.7A14 14 0 0 0 3 12s3.3 6.3 9 6.3a9 9 0 0 0 3.6-.8M10 10a2.9 2.9 0 0 0 4 4',
  show: 'M3 12s3.3-6.3 9-6.3S21 12 21 12s-3.3 6.3-9 6.3S3 12 3 12zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z',
  close: 'M6 6l12 12M18 6 6 18', check: 'M5 12.5l4.5 4.5L19 7.5', plus: 'M12 5v14M5 12h14', left: 'M14.5 5.5 8 12l6.5 6.5', right: 'M9.5 5.5 16 12l-6.5 6.5',
  copy: 'M9 9h8.5A1.5 1.5 0 0 1 19 10.5V19a1.5 1.5 0 0 1-1.5 1.5H9A1.5 1.5 0 0 1 7.5 19v-8.5A1.5 1.5 0 0 1 9 9zM5 15V5.5A1.5 1.5 0 0 1 6.5 4H15',
  play: 'M4 5.5h16v11H4zM9 20h6', shuffle: 'M4 7h3.5l9 10H20M4 17h3.5l2.5-2.8M13.5 9.8 16.5 7H20M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5',
  out: 'M10 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H10M14.5 8l4 4-4 4M18.5 12H10', retry: 'M19 12a7 7 0 1 1-2-4.9M19 4v4h-4',
};
export const Icon = ({ name, fill }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);
export const Mark = () => (
  <span className="mark"><svg viewBox="0 0 40 40" aria-hidden="true" fill="currentColor"><rect width="24" height="17" rx="5" /><rect x="28" width="12" height="27" rx="5" opacity=".6" /><rect y="21" width="12" height="19" rx="5" opacity=".6" /><rect x="16" y="31" width="24" height="9" rx="4.5" /></svg>Collage</span>
);

export function useTheme(theme) {
  useLayoutEffect(() => {
    if (!theme) return;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  }, [theme]);
}
export function useTitle(t) { useEffect(() => { if (t) document.title = t; }, [t]); }

/** The light field behind the glass. The rim highlights follow the pointer. */
export function Sky() {
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches) return;
    let raf;
    const move = (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => document.documentElement.style.setProperty('--light',
        `${Math.round(Math.atan2(e.clientY - innerHeight / 2, e.clientX - innerWidth / 2) * 57.3 + 90)}deg`));
    };
    addEventListener('pointermove', move, { passive: true });
    return () => { removeEventListener('pointermove', move); cancelAnimationFrame(raf); };
  }, []);
  return (
    <>
      <div className="sky" aria-hidden="true"><i /><i /><i /></div>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="refract" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency="0.009 0.013" numOctaves="1" seed="4" result="n" />
          <feGaussianBlur in="n" stdDeviation="2" result="s" />
          <feDisplacementMap in="SourceGraphic" in2="s" scale="60" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
    </>
  );
}
// Only Chromium can bend the backdrop through an SVG filter; everyone else gets the frosted version.
if (navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium')) document.documentElement.classList.add('refracts');

export const Button = ({ kind = 'glass', icon, busy, children, className = '', ...p }) => (
  <button type="button" {...p} disabled={busy || p.disabled} aria-busy={busy || undefined} className={`btn ${kind} ${children ? '' : 'round'} ${className}`}>
    {busy ? <span className="spin" /> : icon && <Icon name={icon} />}{children}
  </button>
);
export const Toggle = ({ label, hint, checked, onChange }) => (
  <label className="row toggle"><span>{label}{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>
);
export const Field = ({ label, hint, ...p }) => (
  <label className="field"><span>{label}</span>{p.rows ? <textarea {...p} /> : <input {...p} />}{hint && <small>{hint}</small>}</label>
);
export const Meter = ({ used, total }) => {
  const f = total ? Math.min(1, used / total) : 1;
  return <span className={`meter ${f > 0.9 ? 'hot' : ''}`} role="img" aria-label={`${Math.round(f * 100)}% used`}><i style={{ transform: `scaleX(${f})` }} /></span>;
};
export function Tabs({ tabs, value, onChange, id, className = '' }) {
  return (
    <div className={`tabs glass ${className}`} role="tablist">
      {tabs.map(([k, label, icon]) => (
        <button key={k} type="button" role="tab" aria-selected={k === value} onClick={() => onChange(k)}>
          {k === value && <motion.span layoutId={id} className="pill" transition={{ type: 'spring', bounce: 0.22, duration: 0.5 }} />}
          {icon && <Icon name={icon} />}<span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function Sheet({ title, onClose, children, wide }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} className={`sheet glass ${wide ? 'wide' : ''}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => {
        const r = ref.current.getBoundingClientRect();
        if (e.target === ref.current && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) onClose();
      }}>
      <header><h2>{title}</h2><Button icon="close" aria-label="Close" onClick={onClose} /></header>
      {children}
    </dialog>
  );
}
export function Confirm({ title, body, action, word, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false), [typed, setTyped] = useState('');
  const toast = useToast();
  return (
    <Sheet title={title} onClose={onClose}>
      <p>{body}</p>
      {word && <Field label={`Type ${word} to confirm`} value={typed} autoCapitalize="none" autoComplete="off" onChange={(e) => setTyped(e.target.value)} />}
      <div className="actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="danger" busy={busy} disabled={word && typed !== word} onClick={async () => {
          setBusy(true);
          try { await onConfirm(); onClose(); } catch (e) { toast(e.message, true); setBusy(false); }
        }}>{action}</Button>
      </div>
    </Sheet>
  );
}

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }) {
  const [list, setList] = useState([]);
  const box = useRef();
  const push = useCallback((text, bad) => {
    const id = Math.random();
    setList((l) => [...l.slice(-2), { id, text, bad }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), bad ? 5500 : 2800);
  }, []);
  // A popover sits in the top layer, so messages stay visible above open sheets.
  useEffect(() => {
    const el = box.current;
    if (!el.showPopover) return;
    if (el.matches(':popover-open')) el.hidePopover();
    if (list.length) el.showPopover();
  }, [list]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div ref={box} popover="manual" className="toasts" role="status">
        <AnimatePresence>{list.map((t) => (
          <motion.div key={t.id} className={`toast glass ${t.bad ? 'bad' : ''}`} initial={{ y: -24, opacity: 0, scale: 0.92 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}>{t.text}</motion.div>
        ))}</AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

/** Balanced columns: each photo goes under the shortest one, so nothing is cropped and order is kept. */
export function Mosaic({ photos, onOpen, selected, onSelect, min = 170 }) {
  const ref = useRef(), [cols, setCols] = useState(2);
  useLayoutEffect(() => {
    const fit = () => setCols(Math.max(2, Math.min(7, Math.floor(ref.current.clientWidth / min))));
    fit();
    const o = new ResizeObserver(fit);
    o.observe(ref.current);
    return () => o.disconnect();
  }, [min]);
  const few = Math.min(cols, Math.max(2, photos.length)), columns = Array.from({ length: few }, () => ({ h: 0, items: [] }));
  photos.forEach((p, i) => {
    const c = columns.reduce((a, b) => (b.h < a.h - 0.01 ? b : a));
    c.items.push([p, i]); c.h += p.h / p.w;
  });
  return (
    <div ref={ref}><div className="mosaic" style={few < cols ? { maxWidth: few * min * 1.7 } : undefined}>
      {columns.map((c, k) => (
        <div key={k}>{c.items.map(([p, i]) => (
          <button key={p.id} type="button" className={`tile ${p.hidden ? 'is-hidden' : ''}`} style={{ aspectRatio: `${p.w} / ${p.h}`, '--i': Math.min(i, 24) }}
            aria-pressed={selected ? selected.has(p.id) : undefined}
            aria-label={`Photo${p.name ? ` by ${p.name}` : ''}, ${new Date(p.at).toLocaleString()}`}
            onClick={() => (selected ? onSelect(p.id) : onOpen(i))}>
            <img src={`/img/${p.key}/thumb`} alt="" loading="lazy" decoding="async" />
            {p.favourite && <span className="badge"><Icon name="heart" fill /></span>}
            {selected && <span className="tick"><Icon name="check" /></span>}
          </button>
        ))}</div>
      ))}
    </div></div>
  );
}

export function Lightbox({ photos, index, setIndex, onClose, actions }) {
  const ref = useRef(), p = photos[index];
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  const go = (n) => { const i = index + n; if (i >= 0 && i < photos.length) setIndex(i); };
  useEffect(() => { for (const n of [1, -1]) if (photos[index + n]) new Image().src = `/img/${photos[index + n].key}/view`; }, [index, photos]);
  if (!p) return null;
  return (
    <dialog ref={ref} className="lightbox" aria-label="Photo" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); }}>
      <img key={`b${p.id}`} className="lb-back" src={`/img/${p.key}/thumb`} alt="" />
      <motion.img key={p.id} className="lb-photo" src={`/img/${p.key}/view`} alt={p.name ? `Photo by ${p.name}` : 'Photo'} style={{ backgroundImage: `url(/img/${p.key}/thumb)`, aspectRatio: `${p.w} / ${p.h}` }}
        initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', bounce: 0.15, duration: 0.45 }}
        drag dragSnapToOrigin dragElastic={0.6} dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
        onDragEnd={(_e, { offset: o }) => { if (o.y > 110 && Math.abs(o.x) < 90) onClose(); else if (o.x < -70) go(1); else if (o.x > 70) go(-1); }} />
      <div className="lb-top"><span className="glass chip">{p.name || 'A guest'}<small>{new Date(p.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></span>
        <Button icon="close" aria-label="Close" onClick={onClose} autoFocus /></div>
      {index > 0 && <Button className="lb-prev" icon="left" aria-label="Previous photo" onClick={() => go(-1)} />}
      {index < photos.length - 1 && <Button className="lb-next" icon="right" aria-label="Next photo" onClick={() => go(1)} />}
      {actions && <div className="lb-actions glass">{actions(p)}</div>}
    </dialog>
  );
}
