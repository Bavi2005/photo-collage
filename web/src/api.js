export async function api(path, { method = 'GET', body, headers } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('No connection. Check your internet and try again.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/^\/(login|me)$/.test(path)) dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status });
  return data;
}

// randomUUID and the clipboard API only exist on https, and this also has to work on plain http.
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}
export const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
let memo;
export function guestId() {
  memo ??= storage.get('pc_guest') || uuid();
  storage.set('pc_guest', memo);
  return memo;
}
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const t = document.createElement('textarea');
  t.value = text; t.style.cssText = 'position:fixed;opacity:0';
  (document.querySelector('dialog[open]') || document.body).append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}

async function toJpeg(file) {
  if (!/hei[cf]/i.test(file.type + file.name)) return file;
  try { // Safari can decode HEIC itself; elsewhere the server explains the problem.
    const bmp = await createImageBitmap(file);
    const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
    c.getContext('2d').drawImage(bmp, 0, 0);
    return (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92))) || file;
  } catch { return file; }
}
export async function upload(code, file, name, onProgress, id) {
  const body = await toJpeg(file);
  for (let attempt = 0; ; attempt++) {
    try {
      return await new Promise((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open('POST', `/api/g/${code}/photos`);
        x.setRequestHeader('Content-Type', 'application/octet-stream');
        x.setRequestHeader('X-Guest', guestId());
        x.setRequestHeader('X-Guest-Name', encodeURIComponent(name));
        x.setRequestHeader('X-Upload-Id', id); // the same for every retry, so a photo is never stored twice
        let timer;
        const wait = (s) => { clearTimeout(timer); timer = setTimeout(() => x.abort(), s * 1000); };
        wait(45);
        x.upload.onprogress = (e) => { wait(45); if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.upload.onload = () => wait(240); // sent; the server may have a queue of photos to get through
        x.onloadend = () => clearTimeout(timer);
        x.onload = () => {
          let d = {};
          try { d = JSON.parse(x.responseText); } catch { /* proxy error page */ }
          if (x.status === 201) resolve(d);
          else reject(Object.assign(new Error(d.error || 'Upload failed.'), { retry: [408, 502, 503, 504].includes(x.status) }));
        };
        x.onerror = x.onabort = () => reject(Object.assign(new Error('Connection dropped. Tap to retry.'), { retry: true }));
        x.send(body);
      });
    } catch (e) {
      if (!e.retry || attempt >= 6) throw e;
      onProgress(0);
      await new Promise((r) => setTimeout(r, Math.min(15000, 1500 * 2 ** attempt) + Math.random() * 1000));
    }
  }
}

export const size = (b) => b >= 1e3 * 2 ** 20 ? `${(b / 2 ** 30).toFixed(b >= 10 * 2 ** 30 ? 0 : 1)} GB` : `${Math.round(b / 2 ** 20)} MB`;
export const day = (d) => d ? new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
export const when = (d) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
export const guestLink = (e) => `${e.public_url || location.origin}/e/${e.code}`;
export function save(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30e3);
}
