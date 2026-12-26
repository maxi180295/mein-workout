#!/usr/bin/env python3
"""Baut die Web-App nach docs/. Quellen: src/ (gemeinsam genutzt), dazu die Dateien neben diesem Skript."""
import hashlib, pathlib, re, shutil
root = pathlib.Path(__file__).parent; src = root / 'src'; out = root / 'docs'
shutil.rmtree(out, ignore_errors=True); (out / 'fonts').mkdir(parents=True)
for f in ('style.css', 'data.js', 'app.js'): shutil.copyfile(src / f, out / f)
for f in ('store.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'): shutil.copyfile(root / f, out / f)
for f in (root / 'fonts').iterdir(): shutil.copyfile(f, out / 'fonts' / f.name)
h = (src / 'index.html').read_text()
h = re.sub(r'<meta name="claude:search"[^>]*>\n', '', h)
h = re.sub(r'<link rel="stylesheet" href="https://fonts[^>]*>', '<link rel="stylesheet" href="fonts/fonts.css">', h)
h = h.replace('initial-scale=1">', '''initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="theme-color" content="#0e1116"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black"><meta name="apple-mobile-web-app-title" content="Workout"><meta name="robots" content="noindex">
<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><link rel="icon" href="icon-192.png">''')
h = h.replace('<script src="data.js">', '<script src="store.js"></script><script src="data.js">')
(out / 'index.html').write_text(h); (out / '.nojekyll').write_text('')
files = sorted(p.relative_to(out).as_posix() for p in out.rglob('*') if p.is_file() and p.name != '.nojekyll' and not p.name.endswith('.txt'))
ver = hashlib.sha256(b''.join((out / f).read_bytes() for f in files)).hexdigest()[:12]
(out / 'sw.js').write_text('''// Erzeugt von build.py. Die App startet aus dem Cache und läuft ohne Netz. Eine neue Version gilt ab dem nächsten Start.
const CACHE = 'workout-%s', FILES = %s;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('workout-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
''' % (ver, str(['./'] + [f for f in files if f != 'index.html'])))
print(ver, len(files))
