// Speicher der Web-App: alles liegt in IndexedDB auf diesem Gerät, nichts wird übertragen.
// Bietet dieselbe kleine Schnittstelle (doc, collection, onSnapshot), die app.js erwartet.
{
  window.GYM_LOCAL = true;
  const META = { fromCache: false, hasPendingWrites: false }, copy = o => JSON.parse(JSON.stringify(o));
  const open = () => new Promise((ok, no) => {
    const r = indexedDB.open('mein-workout', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked'));
  });
  async function start() {
    const idb = await open(), all = new Map(), subs = new Set();
    await new Promise((ok, no) => { const r = idb.transaction('docs').objectStore('docs').openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return ok(); all.set(c.key, c.value); c.continue() }; r.onerror = () => no(r.error) });
    const snap = p => ({ id: p.split('/').pop(), exists: all.has(p), data: () => all.has(p) ? copy(all.get(p)) : undefined, metadata: META });
    const put = (p, v) => new Promise((ok, no) => {
      const t = idb.transaction('docs', 'readwrite'), s = t.objectStore('docs'); v === undefined ? s.delete(p) : s.put(v, p);
      t.oncomplete = () => { v === undefined ? all.delete(p) : all.set(p, v); subs.forEach(f => f(p)); ok() }; t.onerror = t.onabort = () => no(t.error || new Error('abort'));
    });
    const listen = (hit, read, next) => { const f = p => { if (hit(p)) next(read()) }; subs.add(f); queueMicrotask(() => next(read())); return () => subs.delete(f) };
    const collection = name => {
      let key = null, dir = 1, max = Infinity;
      const read = () => { let l = [...all.keys()].filter(p => p.startsWith(name + '/')); if (key) l.sort((a, b) => ((all.get(a)[key] ?? 0) - (all.get(b)[key] ?? 0)) * dir); l = l.slice(0, max).map(snap); return { docs: l, size: l.length, empty: !l.length, metadata: META } };
      const q = { orderBy: (k, d) => (key = k, dir = d === 'desc' ? -1 : 1, q), limit: n => (max = n, q), onSnapshot: next => listen(p => p.startsWith(name + '/'), read, next) }; return q;
    };
    let asked = false;
    return { collection, doc: p => ({ get: async () => snap(p), set: v => { if (!asked) { asked = true; navigator.storage?.persist?.().catch(() => {}) } return put(p, copy(v)) }, delete: () => put(p), onSnapshot: next => listen(x => x === p, () => snap(p), next) }) };
  }
  const ready = start();
  window.claude = { use: name => name === 'db' ? ready : Promise.resolve(null) };
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
