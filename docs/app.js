{
const $ = s => document.querySelector(s), app = $('#app'), dlg = $('#dlg'), bar = $('#bar');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null };
const de = n => n == null ? '–' : (Math.round(n * 100) / 100).toLocaleString('de-DE');
const iso = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const toDate = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d) };
const ago = s => { const n = Math.round((toDate(iso()) - toDate(s)) / 864e5); return n <= 0 ? 'heute' : n === 1 ? 'gestern' : `vor ${n} Tagen` };
const fmt = s => toDate(s).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const copy = o => JSON.parse(JSON.stringify(o));
const LS = { get(k, f) { try { return JSON.parse(localStorage.getItem(k)) ?? f } catch { return f } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)) } catch {} } };

/* ---------- Zustand ---------- */
let db = null, dbState = 'lädt', planOk = false;
let plan = null, stored = [], custom = [];
let outbox = LS.get('gym-outbox', []), draft = LS.get('gym-draft', null);
let V = { tab: 'training', day: null, edit: false, live: false, extra: [], pick: null, q: '', mus: '', kind: '', basis: '', prog: '', hist: 'liste', show: '', idea: 0 };
let audio = null;
const LOCAL = !!window.GYM_LOCAL;   // eigenständige Web-App: Daten nur auf dem Gerät (store.js)
const conf = {};   // welche Daten der Speicher sicher geliefert hat; ohne das keine Sicherung
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const allEx = () => EX.concat(custom);
const exOf = id => allEx().find(e => e.id === id) || { id, name: 'Unbekannte Übung', kind: 'B', prim: [], sec: [], lo: 8, hi: 12, step: 2.5, how: [], avoid: '' };
const workouts = () => { const ids = new Set(outbox.map(w => w.id)); return outbox.concat(stored.filter(w => !ids.has(w.id))).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.start || 0) - (a.start || 0)) };
const items = day => plan?.days?.[day] || [];
const unit = e => e.id === 'plank' ? 'Sek.' : 'Wdh.';
const kgLabel = e => e.kind === 'KH' ? 'kg pro Hantel' : e.kind === 'B' ? 'Zusatz-kg' : 'kg';

/* ---------- Speichern ---------- */
const chain = {};
const write = (key, fn) => chain[key] = (chain[key] || Promise.resolve()).catch(() => {}).then(fn);
function toast(text, label, fn) {
  const t = $('#toast'); t.textContent = ''; const p = document.createElement('p'); p.textContent = text; t.append(p);
  if (label) { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { t.textContent = ''; fn() }; t.append(b) }
  clearTimeout(toast.t); toast.t = setTimeout(() => t.textContent = '', label ? 8000 : 2600);
}
let flushing = false;
async function flush() {
  if (!db || flushing) return; flushing = true;
  for (const w of [...outbox]) {
    try { await db.doc('workouts/' + w.id).set(w); stored = stored.filter(x => x.id !== w.id).concat(w); outbox = outbox.filter(x => x !== w); LS.set('gym-outbox', outbox.length ? outbox : null) }
    catch { break }
  }
  flushing = false; if (!V.live) render();
}
addEventListener('online', flush); setInterval(() => outbox.length && flush(), 30000);
function savePlan(next) {
  if (!planOk) { toast('Der Plan ist noch nicht geladen. Versuch es gleich noch einmal.'); return false }
  const old = plan; plan = next; render();
  write('plan', () => db.doc('plan/main').set(next)).catch(() => { if (plan === next) plan = old; render(); toast('Die Änderung am Plan wurde nicht gespeichert.') });
  return true;
}
const editPlan = fn => { const p = copy(plan || { days: {} }); p.days ||= {}; for (const d in DAYS) p.days[d] ||= []; fn(p); return savePlan(p) };
let dt;
function saveDraft() {
  if (draft) draft.upd = Date.now(); LS.set('gym-draft', draft); clearTimeout(dt);
  if (db && draft) dt = setTimeout(() => { const d = copy(draft); write('draft', () => draft?.id === d.id ? db.doc('state/draft').set(d) : null).catch(() => {}) }, 2500);
}
function clearDraft() { draft = null; clearTimeout(dt); LS.set('gym-draft', null); if (db) write('draft', () => db.doc('state/draft').delete()).catch(() => {}) }

async function connect() {
  const slow = setTimeout(() => { if (dbState === 'lädt') { dbState = 'langsam'; render() } }, 10000);
  try { db = await window.claude?.use('db') || null } catch { db = null }
  if (!db) { clearTimeout(slow); dbState = 'aus'; render(); return }
  const fail = () => { dbState = 'aus'; planOk = false; clearTimeout(slow); if (!V.live) render() };
  const ok = s => { if (!s.metadata.fromCache) { clearTimeout(slow); dbState = 'da' } if (!V.live) render() };
  db.doc('plan/main').onSnapshot(s => { if (!s.metadata.hasPendingWrites) plan = s.exists ? copy(s.data()) : plan && s.metadata.fromCache ? plan : null; if (!s.metadata.fromCache) planOk = conf.plan = true; ok(s) }, fail);
  db.collection('workouts').orderBy('start', 'desc').limit(1000).onSnapshot(s => { stored = s.docs.map(d => ({ ...d.data(), id: d.id })); if (!s.metadata.fromCache) conf.workouts = true; ok(s) }, fail);
  db.collection('custom').onSnapshot(s => { custom = s.docs.map(d => ({ prim: [], sec: [], how: [], ...d.data(), id: d.id })); if (!s.metadata.fromCache) conf.custom = true; ok(s) }, fail);
  try {
    const s = await db.doc('state/draft').get(), r = s.exists ? copy(s.data()) : null;
    if (r?.entries && !workouts().some(w => w.id === r.id && !r.editing) && (!draft || (draft.id === r.id && r.upd > draft.upd))) { draft = r; LS.set('gym-draft', draft); render() }
  } catch {}
  flush();
}

/* ---------- Rechnen ---------- */
const e1 = (kg, r) => kg * (1 + r / 30);
const round = (v, step) => Math.max(0, Math.floor(v / step + 1e-6) * step);
function history(ex, skip) {
  const out = [];
  for (const w of workouts()) if (w.id !== skip) for (const en of w.entries || []) if (en.ex === ex && en.sets?.length) out.push({ date: w.date, sets: en.sets });
  return out;
}
const planItem = ex => { for (const d in DAYS) { const i = items(d).find(i => i.ex === ex); if (i) return i } };
const cfg = (e, it) => ({ lo: it?.lo ?? e.lo, hi: it?.hi ?? e.hi, step: it?.step ?? e.step, n: it?.n ?? 3 });
// Doppelte Progression: erst Wiederholungen bis zur Obergrenze, dann Gewicht um einen Schritt rauf.
function suggest(ex, it, skip) {
  const e = exOf(ex), c = cfg(e, it), h = history(ex, skip);
  const base = h[0]?.sets || (it?.kg?.length ? it.kg.map((kg, i) => ({ kg, reps: it.reps?.[i] ?? null })) : null);
  const range = `${c.lo} bis ${c.hi} ${unit(e)}`;
  if (!base) { const g = guess(e, c); return { type: 'neu', sets: Array.from({ length: c.n }, () => ({ kg: g?.kg ?? null, reps: null })), text: g ? `Neu für dich. Zum Herantasten etwa ${de(g.kg)} kg, Ziel ${range}.` : `Neu für dich. Starte leicht und taste dich an ${range} heran.` } }
  const sets = Array.from({ length: Math.max(c.n, base.length) }, (_, i) => ({ ...(base[i] || base[base.length - 1]) })).map(s => ({ kg: s.kg ?? null, reps: s.reps ?? null }));
  const known = base.filter(s => s.reps != null);
  if (!known.length) return { type: 'offen', sets, text: `Wiederholungen noch offen. Ziel ${range}.` };
  const top = Math.max(...base.map(s => s.kg || 0)), ws = base.filter(s => (s.kg || 0) === top && s.reps != null);
  if (known.length >= c.n && ws.every(s => s.reps >= c.hi)) {
    if (e.id === 'plank') return { type: 'halt', sets, text: 'Obergrenze geschafft. Halte länger oder nimm eine schwerere Übung.' };
    return { type: 'up', sets: sets.map(s => ({ kg: (s.kg || 0) + c.step, reps: c.lo })), text: `Zeit für mehr: ${de(top + c.step)} kg. Du hast ${ws.length === 1 ? 'im schwersten Satz' : 'in allen schweren Sätzen'} ${c.hi} ${unit(e)} geschafft.` };
  }
  const low = ss => { const t = Math.max(...ss.map(s => s.kg || 0)); return ss.filter(s => (s.kg || 0) === t).every(s => s.reps < c.lo) };
  if (h.length > 1 && top > 0 && low(h[0].sets) && low(h[1].sets)) {
    const kg = Math.max(0, Math.min(round(top * .92, c.step), top - c.step));
    return { type: 'down', sets: sets.map(s => ({ kg: Math.max(0, (s.kg || 0) - (top - kg)), reps: c.lo })), text: `Zweimal unter ${c.lo} ${unit(e)}. Geh auf ${de(kg)} kg zurück und arbeite dich sauber hoch.` };
  }
  return { type: 'halt', sets, text: e.id === 'plank' ? `Halte heute etwas länger als zuletzt. Ziel ${range}.` : `Gewicht halten und eine Wiederholung mehr versuchen. Schaffst du ${c.hi} ${ws.length === 1 ? 'im schwersten Satz' : 'in allen schweren Sätzen'}, geht es hoch.` };
}
function guess(e, c = cfg(e)) {
  if (!e.rel) return null; const src = history(e.rel[0])[0]?.sets || (i => i?.kg?.map((kg, k) => ({ kg, reps: i.reps?.[k] })))(planItem(e.rel[0]));
  const m = Math.max(0, ...(src || []).filter(s => s.kg && s.reps).map(s => e1(s.kg, Math.min(s.reps, 12)))); if (!m) return null;
  const kg = round(m * e.rel[1] / (1 + (c.hi + 3) / 30), c.step); return kg ? { kg, from: exOf(e.rel[0]).name } : null;
}
function volume(basis) {
  const v = Object.fromEntries(Object.keys(MUSCLES).map(m => [m, 0]));
  const add = (ex, n) => { const e = exOf(ex); e.prim.forEach(m => m in v && (v[m] += n)); e.sec.forEach(m => m in v && (v[m] += n / 2)) };
  if (basis === 'plan') { for (const d in DAYS) items(d).forEach(i => add(i.ex, i.n || 3)); return v }
  const now = toDate(iso()), age = w => Math.round((now - toDate(w.date)) / 864e5), lim = basis === '4w' ? 28 : 7;
  const ws = workouts().filter(w => age(w) >= 0 && age(w) < lim); ws.forEach(w => (w.entries || []).forEach(en => add(en.ex, en.sets.length)));
  if (basis === '4w' && ws.length) { const all = workouts(), first = age(all[all.length - 1]), wk = Math.min(4, Math.max(1, Math.ceil((first + 1) / 7))); for (const m in v) v[m] /= wk }
  return v;
}
const state = (m, n) => n >= MUSCLES[m][1] ? 2 : n >= MUSCLES[m][1] / 2 ? 1 : 0;
const gaps = v => Object.keys(MUSCLES).filter(m => v[m] < MUSCLES[m][1]).sort((a, b) => v[a] / MUSCLES[a][1] - v[b] / MUSCLES[b][1]);
const week = () => Math.floor((toDate(iso()) - new Date(2024, 0, 1)) / 6048e5);
function ideas(day) {
  const v = volume('plan'), used = new Set(Object.keys(DAYS).flatMap(d => items(d).map(i => i.ex))), out = [];
  const cand = m => EX.filter(e => e.day === day && !used.has(e.id) && e.prim.includes(m)), rot = a => a[week() % a.length];
  for (const m of gaps(v)) { if (out.length === 2) break; const c = cand(m).filter(e => !out.some(o => o.e.id === e.id)); if (c.length) out.push({ e: rot(c), why: `${MUSCLES[m][0]}: ${de(v[m])} von ${MUSCLES[m][1]} Sätzen pro Woche` }) }
  const main = items(day).map(i => exOf(i.ex)); for (let k = 0; k < main.length; k++) {
    const o = main[(week() + k) % main.length], c = EX.filter(e => !used.has(e.id) && e.day === day && e.prim[0] === o.prim[0] && !out.some(x => x.e.id === e.id));
    if (c.length) { out.push({ e: rot(c), why: `Zur Abwechslung statt ${o.name}`, swap: o.id }); break }
  }
  return out;
}

/* ---------- Ansichten ---------- */
const valText = (kg, reps, e) => {
  const same = a => a.every(x => x === a[0]);
  if (!kg?.length) return 'Gewicht offen'; const r = (reps || []).map(x => x ?? '?');
  const known = r.some(x => x !== '?'), w = k => (e.kind === 'B' && !k ? 'ohne Zusatz' : de(k) + ' kg');
  if (same(kg)) return w(kg[0]) + (known ? ' × ' + (same(r) ? r[0] : r.join(', ')) : '');
  return kg.map((k, i) => de(k) + '×' + (r[i] ?? '?')).join(', ') + ' kg';
};
const F = { schulter: 'M40 76Q48 78 50 88L47 106Q43 94 40 82Z', seit: 'M51 79Q61 86 61 106Q55 112 50 106L52 90Z', brust: 'M2 78Q20 72 38 82Q44 98 35 110Q18 118 2 108Z', bizeps: 'M49 112Q58 110 60 122Q61 140 57 152Q51 140 48 114Z', bauch: 'M2 116L22 118Q24 160 17 196Q8 210 2 214Z', quads: 'M14 222Q34 210 40 240Q40 280 32 302L20 302Q12 270 14 222Z', adduktoren: 'M3 228L12 226Q12 262 16 290Q7 270 3 228Z' },
  B = { obruecken: 'M1 60L10 62Q24 70 38 77Q34 98 23 112L1 138Z', hinten: 'M42 77Q58 80 60 104Q52 109 45 101Q40 90 42 77Z', lat: 'M36 101Q42 116 38 138Q32 160 14 172L4 142Q22 126 28 112Z', unruecken: 'M1 146L13 176Q14 192 1 198Z', trizeps: 'M48 111Q60 109 63 126Q64 146 58 156Q50 140 48 111Z', gluteus: 'M1 202Q20 190 36 206Q42 228 28 240Q10 244 1 232Z', hams: 'M8 247Q26 246 38 239Q42 270 32 304L16 304Q8 270 8 247Z', waden: 'M14 316Q28 308 34 330Q34 352 24 370L16 370Q8 340 14 316Z' };
const OUT = 'M0 5Q17 6 17 28Q16 42 9 50L10 58Q24 66 42 72Q62 78 64 104L67 140L76 190L79 222Q78 238 70 238Q63 232 64 216L55 165L46 122L41 130L34 170Q36 190 42 210Q48 250 36 306Q41 340 26 384L24 398Q32 408 28 414L8 414L10 350Q9 325 11 308Q4 270 2 226L0 224Z';

// Kleine Körperfigur: hebt Haupt- (h) und Hilfsmuskeln (k) hervor. side: 'f' vorn, 'b' hinten, sonst beide
const bodyFig = (prim, sec, side) => {
  const one = (set, x) => `<g transform="translate(${x} 0)">${[1, -1].map(k => `<g transform="scale(${k} 1)"><path class="o" d="${OUT}"/>${Object.entries(set).map(([m, p]) => prim.includes(m) ? `<path class="h" d="${p}"/>` : sec.includes(m) ? `<path class="k" d="${p}"/>` : '').join('')}</g>`).join('')}</g>`;
  return side ? `<svg class="body" viewBox="0 0 164 420" aria-hidden="true">${one(side === 'f' ? F : B, 82)}</svg>` : `<svg class="body" viewBox="0 0 330 420" aria-hidden="true">${one(F, 82)}${one(B, 248)}</svg>`;
};
const sideOf = prim => prim.some(m => m in F) ? 'f' : 'b';
function banner() {
  if (outbox.length && dbState !== 'lädt') return `<p class="pad warn">${outbox.length === 1 ? 'Ein Training liegt' : outbox.length + ' Trainings liegen'} erst auf diesem Gerät und wird übertragen, sobald die Verbindung steht.</p>`;
  if (dbState === 'aus') return '<p class="pad warn">' + (LOCAL ? 'Der Speicher auf diesem Gerät lässt sich nicht öffnen. Schließ die App ganz und öffne sie neu, nicht im privaten Modus.' : 'Der Speicher ist gerade nicht erreichbar. Öffne die App angemeldet bei Claude, damit dein Plan und Verlauf erscheinen.') + '</p>';
  if (dbState === 'langsam') return '<p class="pad warn">Deine Daten laden langsam. Prüf kurz deine Verbindung.</p>';
  return '';
}

const lastOf = d => workouts().find(w => w.day === d)?.date;
const nextDay = () => { const ds = Object.keys(DAYS); return workouts().length ? [...ds].sort((a, b) => (lastOf(a) || '') < (lastOf(b) || '') ? -1 : (lastOf(a) || '') > (lastOf(b) || '') ? 1 : 0)[0] : ds[0] };
function vWelcome() {
  if (LOCAL && !standalone && /iPhone|iPad/.test(navigator.userAgent) && !V.browser) return `<div class="pad"><h1>Leg die App auf deinen Home-Bildschirm</h1><p class="mute" style="margin-top:10px">Mach das zuerst. Die App auf dem Home-Bildschirm hat einen eigenen Speicher, getrennt von Safari.</p><ol class="steps"><li>Tippe in Safari auf <b>Teilen</b>. Je nach Ansicht steckt es hinter den drei Punkten.</li><li>Wähle <b>Zum Home-Bildschirm</b>.</li><li>Lass <b>Als Web-App öffnen</b> eingeschaltet, falls es angezeigt wird, und tippe auf <b>Hinzufügen</b>.</li><li>Öffne <b>Workout</b> über das neue Symbol.</li></ol><button class="link" data-a="browser">Trotzdem hier im Browser nutzen</button></div>`;
  return `<div class="pad"><h1>Willkommen</h1><p class="mute" style="margin:10px 0 18px">Übernimm deinen Plan und deine Trainings aus einer Sicherung oder stell dir einen neuen Plan zusammen.</p><button class="main go" data-a="restore">Plan übernehmen</button><div class="grid3" style="margin-top:22px">${Object.keys(DAYS).map(d => `<button data-a="day" data-d="${d}">${DAYS[d].name}</button>`).join('')}</div><p class="sm mute" style="margin-top:10px">Tippe auf einen Tag, um neu anzufangen.</p></div>`;
}
const needBackup = () => { if (!LOCAL) return false; const w = workouts()[0], t = LS.get('gym-backup', 0); return !!w && (!t || (Date.now() - t > 12096e5 && w.start > t)) };
function vHome() {
  if (LOCAL && planOk && !plan && !workouts().length) return banner() + vWelcome();
  const d = V.show || (draft?.day in DAYS ? draft.day : nextDay()), list = items(d), v = volume('plan'), g = plan ? gaps(v)[0] : null, last = lastOf(d);
  const prim = [...new Set(list.flatMap(i => exOf(i.ex).prim))], sets = list.reduce((a, i) => a + (i.n || 3), 0), run = draft && !draft.editing;
  const now = toDate(iso()), mon = new Date(now); mon.setDate(now.getDate() - (now.getDay() + 6) % 7);
  const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(mon); x.setDate(mon.getDate() + i); const w = workouts().find(w => w.date === iso(x)); return `<span>${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][i]}<i class="${w ? 'on d-' + w.day : ''} ${iso(x) === iso() ? 'now' : ''}" ${w ? `aria-label="${DAYS[w.day]?.name} trainiert"` : ''}>${x.getDate()}</i></span>` }).join('');
  return banner() + `<section class="pad hero d-${d}"><div class="disc"></div><div class="seg">${Object.keys(DAYS).map(k => `<button data-a="showDay" data-d="${k}" aria-pressed="${k === d}">${DAYS[k].name}</button>`).join('')}</div>
  <div class="in"><div><p style="margin:0">${run && draft.day === d ? 'Läuft gerade' : d === nextDay() ? 'Heute dran' : 'Dein Trainingstag'}</p><h1>${DAYS[d].name}</h1><p>${DAYS[d].sub}</p><div class="facts"><span><b>${list.length}</b>Übungen</span><span><b>${sets}</b>Sätze</span></div><p class="sm" style="margin:12px 0 0">${last ? 'Zuletzt ' + ago(last) : 'Noch nicht getrackt'}</p></div>${bodyFig(prim, [], d === 'ruecken' ? 'b' : 'f')}</div>
  <button class="main" data-a="${run ? 'resume' : 'day'}" data-d="${d}">${run ? 'Laufendes Training fortsetzen' : 'Weiter zum Training'}</button></section>
  <div class="pad"><h2>Diese Woche</h2><div class="week">${days}</div>
  ${g ? `<button class="tile" data-a="toMus"><span><span class="mute sm">Kommt in deinem Plan zu kurz</span><b>${MUSCLES[g][0]}</b></span><span class="ar">›</span></button>` : ''}${needBackup() ? '<button class="tile" data-a="data"><span><b>Sicherung speichern</b><span class="mute sm">Deine Daten liegen nur auf diesem Gerät.</span></span><span class="ar">›</span></button>' : ''}</div>`;
}
function vDay() {
  const d = V.day, list = items(d), q = V.edit ? -1 : list.findIndex(i => i.check?.length), open = list.filter(i => i.check?.length).length;
  return banner() + `<div class="pad head d-${d}"><div class="row top"><button data-a="home">‹ Übersicht</button>${list.length ? `<button data-a="edit">${V.edit ? 'Fertig' : 'Plan bearbeiten'}</button>` : ''}</div><h1>${DAYS[d].name}</h1><p style="margin:4px 0 0">${list.length} Übungen, ${DAYS[d].sub}</p></div>
  <div class="pad">${q >= 0 ? `<div class="ask d-${d}"><p class="mute sm" style="margin:0">${open === 1 ? 'Eine Frage' : open + ' Fragen'} zu deiner Notiz</p><p>Was meinst du mit „${esc(list[q].note)}“?</p><div class="row">${list[q].check.map(x => `<button data-a="fix" data-i="${q}" data-ex="${esc(x)}">${esc(exOf(x).name)}</button>`).join('')}<button data-a="pickfix" data-i="${q}">Andere</button></div></div>` : ''}
  ${list.length && !V.edit ? `<button class="main go" data-a="start">Training starten</button><button class="tile" data-a="ideas" style="margin-bottom:22px"><span><b>Vorschläge für heute</b><span class="mute sm">${V.extra.length ? V.extra.length + ' ausgewählt' : 'Neue Übungen mit Anleitung'}</span></span><span class="ar">›</span></button>` : ''}
  ${list.length ? '' : `<p>${plan || planOk ? 'Für diesen Tag steht noch nichts im Plan. Füge Übungen hinzu.' : 'Dein Plan wird geladen …'}</p>`}
  <ul class="list">${list.map((it, i) => {
    const e = exOf(it.ex), s = suggest(it.ex, it), h = history(it.ex)[0], c = cfg(e, it);
    return `<li>${V.edit ? `<div class="row top"><b>${esc(e.name)}</b><span class="row" style="flex-wrap:nowrap;gap:0"><button class="x" data-a="up" data-i="${i}" aria-label="Nach oben" ${i ? '' : 'disabled'}>↑</button><button class="x" data-a="down" data-i="${i}" aria-label="Nach unten" ${i < list.length - 1 ? '' : 'disabled'}>↓</button><button class="x" data-a="del" data-i="${i}" aria-label="Entfernen">✕</button></span></div><button class="link sm" data-a="cfg" data-i="${i}">${c.n} Sätze, ${c.lo} bis ${c.hi} ${unit(e)}, Schritt ${de(c.step)} kg</button>`
      : `<button class="item" data-a="info" data-ex="${esc(it.ex)}"><span class="n">${i + 1}</span><span class="g"><b>${esc(e.name)}</b><span class="mute sm">${esc(h ? valText(h.sets.map(x => x.kg), h.sets.map(x => x.reps), e) : valText(it.kg, it.reps, e))}${s.type === 'up' ? ', heute mehr Gewicht' : ''}</span></span><span class="ar">›</span></button>`}</li>`
  }).join('')}</ul><button data-a="add" style="margin-top:14px">Übung hinzufügen</button></div>`;
}
function ideaDlg() {
  const l = ideas(V.day); if (!l.length) return show(`<div class="row top"><h2 style="margin:0">Keine neuen Vorschläge</h2>${closeBtn}</div><p>Dein Plan deckt diesen Tag schon gut ab.</p>`);
  const n = V.idea % l.length, o = l[n], e = o.e, on = V.extra.some(x => x.ex === e.id), g = guess(e);
  show(`<div class="row top"><span class="mute">Vorschlag ${n + 1} von ${l.length}</span>${closeBtn}</div><div class="row top" style="align-items:start"><div><h2>${esc(e.name)}</h2><p>${esc(o.why)}</p>${g ? `<p>Zum Herantasten etwa <b>${de(g.kg)} kg</b>.</p>` : ''}</div><div style="width:90px;flex:none">${bodyFig(e.prim, e.sec, sideOf(e.prim))}</div></div><h3>So geht's</h3><ol>${e.how.map(x => `<li>${esc(x)}</li>`).join('')}</ol><p class="sm mute">Häufiger Fehler: ${esc(e.avoid)}</p>
  <button class="main ${on ? '' : 'go'}" data-a="extra" data-ex="${e.id}" data-swap="${o.swap || ''}" aria-pressed="${on}">${on ? 'Heute dabei ✓' : o.swap ? 'Heute tauschen' : 'Heute dazunehmen'}</button><div class="grid2" style="margin-top:10px">${o.swap ? '<span></span>' : `<button data-a="toplan" data-ex="${e.id}">Fest in den Plan</button>`}<button data-a="nextIdea">Nächster ›</button></div>`);
}
const entry = (ex, it) => { const s = suggest(ex, it); return { ex, sets: s.sets.map(x => ({ ...x, ok: false })), hint: s.text, type: s.type } };
function vEdit() {
  const d = draft; if (d.open == null) d.open = 0;
  return `<div class="pad head d-${d.day}"><div class="row top"><button data-a="discard">Abbrechen</button><button data-a="finish">${d.editing ? 'Speichern' : 'Beenden'}</button></div><h1 style="margin-top:14px">${DAYS[d.day]?.name}</h1>
  ${d.editing ? `<label style="margin:8px 0 0">Datum<input type="date" id="wdate" value="${esc(d.date)}" max="${iso()}" style="color:var(--ink)"></label>` : `<p style="margin:0">${d.entries.filter(e => e.sets.length && e.sets.every(s => s.ok)).length} von ${d.entries.length} Übungen geschafft</p>`}</div>
  <div class="pad"><ul class="list">${d.entries.map((en, i) => {
    const e = exOf(en.ex), n = en.sets.filter(s => s.ok).length, open = d.open === i;
    return `<li id="en${i}"><button class="item" data-a="open" data-i="${i}" aria-expanded="${open}"><b>${esc(e.name)}</b><span class="v" ${n && n === en.sets.length ? 'style="color:var(--live)"' : ''}>${n && n === en.sets.length ? '✓ ' : ''}${n}/${en.sets.length}</span></button>
    ${!open ? '' : `${en.hint ? `<p class="hint ${en.type === 'up' ? 'up' : ''}">${esc(en.hint)}</p>` : ''}
    <div class="set lab"><span></span><span>${kgLabel(e)}</span><span>${unit(e)}</span><span>Fertig</span></div>
    ${en.sets.map((s, k) => `<div class="set"><b>${k + 1}</b><input id="k${i}-${k}" data-f="kg" data-i="${i}" data-k="${k}" inputmode="decimal" autocomplete="off" aria-label="Satz ${k + 1} ${kgLabel(e)}" value="${s.kg == null ? '' : de(s.kg).replace('.', '')}" placeholder="${e.kind === 'B' ? '0' : ''}"><span class="rep"><button data-a="rep" data-n="-1" data-i="${i}" data-k="${k}" aria-label="Eine weniger">−</button><input id="r${i}-${k}" data-f="reps" data-i="${i}" data-k="${k}" inputmode="numeric" autocomplete="off" aria-label="Satz ${k + 1} ${unit(e)}" value="${s.reps ?? ''}"><button data-a="rep" data-n="1" data-i="${i}" data-k="${k}" aria-label="Eine mehr">+</button></span><button class="chk" data-a="chk" data-i="${i}" data-k="${k}" aria-pressed="${!!s.ok}" aria-label="Satz ${k + 1} fertig">✓</button></div>`).join('')}
    <div class="row" style="margin-top:12px"><button data-a="kgall" data-n="-1" data-i="${i}">−${de(cfg(e, planItem(en.ex)).step)} kg</button><button data-a="kgall" data-n="1" data-i="${i}">+${de(cfg(e, planItem(en.ex)).step)} kg</button><button data-a="setadd" data-i="${i}">Satz dazu</button>${en.sets.length > 1 ? `<button data-a="setdel" data-i="${i}">Satz weg</button>` : ''}</div>
    <div class="row" style="gap:18px"><button class="link" data-a="info" data-ex="${esc(en.ex)}">Ausführung</button><button class="link" data-a="swap" data-i="${i}">Übung tauschen</button><button class="link" data-a="enDel" data-i="${i}">Heute auslassen</button></div>`}</li>`
  }).join('')}</ul><div class="row" style="margin-top:14px"><button data-a="addLive">Übung hinzufügen</button><button class="link" data-a="discard">${d.editing ? 'Änderungen verwerfen' : 'Training verwerfen'}</button></div></div>`;
}

/* ---------- Geführtes Training ---------- */
const done = en => en.sets.length > 0 && en.sets.every(s => s.ok);
// Nächste offene Übung: erst der Reihe nach, zurückgestellte ganz zum Schluss
function nextOpen(from, skip) {
  const l = draft.entries, n = l.length, ord = Array.from({ length: n }, (_, k) => (from + k) % n).filter(i => i !== skip && !done(l[i]));
  return ord.find(i => !l[i].later) ?? ord[0] ?? -1;
}
const setTxt = (s, e) => `${s.kg || e.kind !== 'B' ? de(s.kg) + ' kg × ' : ''}${s.reps ?? '?'}`;
function vLive() {
  const d = draft, n = d.entries.length; if (!(d.open >= 0 && d.open < n)) d.open = Math.max(0, nextOpen(0));
  const fin = d.entries.every(done), all = fin && !d.rest && !d.look, i = d.open, en = d.entries[i];
  const top = `<div class="pad live"><div class="row top"><button class="bk" data-a="home">‹ Übersicht</button><span class="lt"><span class="dot"></span><b>Live</b> <span id="el"></span></span><button data-a="finish">Beenden</button></div>
  <div class="bars">${d.entries.map((x, k) => `<button data-a="jump" data-i="${k}" aria-label="${esc(exOf(x.ex).name)}" ${k === i && !all ? 'aria-current="step"' : ''}><i><i style="width:${x.sets.filter(s => s.ok).length / (x.sets.length || 1) * 100}%"></i></i></button>`).join('')}</div></div>`;
  if (!n) return top + '<div class="pad"><h1>Noch keine Übung</h1><button class="main go" data-a="addLive" style="margin-top:16px">Übung hinzufügen</button></div>';
  if (all) {
    const s = d.entries.flatMap(x => x.sets), vol = d.entries.reduce((a, x) => a + x.sets.reduce((b, q) => b + (q.kg || 0) * (q.reps || 0) * (exOf(x.ex).kind === 'KH' ? 2 : 1), 0), 0);
    return top + `<div class="pad lv"><div><h1>Stark, alles geschafft!</h1><p class="mute" style="margin-top:8px">${DAYS[d.day].name} ist komplett abgehakt.</p></div><div class="sum"><div><b>${n}</b>Übungen</div><div><b>${s.length}</b>Sätze</div><div><b>${Math.max(1, Math.round((Date.now() - d.start) / 6e4))}</b>Minuten</div></div><p class="mute">Insgesamt bewegt: rund ${Math.round(vol).toLocaleString('de-DE')} kg.</p><button class="main go" data-a="finish">Training speichern</button><div class="grid2"><button data-a="addLive">Noch eine Übung</button><button data-a="flow">Sätze ansehen</button></div></div>`;
  }
  const e = exOf(en.ex), k0 = en.sets.findIndex(s => !s.ok), k = d.sel != null && d.sel < en.sets.length ? d.sel : Math.max(0, k0), s = en.sets[k], c = cfg(e, planItem(en.ex));
  const chips = `<div class="sets">${en.sets.map((x, q) => `<button class="${x.ok ? 'ok' : ''}" data-a="sel" data-k="${q}" aria-pressed="${q === k && !d.rest}">${x.ok ? '✓ ' : ''}Satz ${q + 1}<br><span class="sm">${setTxt(x, e)}</span></button>`).join('')}</div>`;
  const focus = d.rest ? `<div class="focus" style="text-align:center"><div class="ring"><svg viewBox="0 0 210 210"><circle cx="105" cy="105" r="97"/><circle class="r" id="rr" cx="105" cy="105" r="97" stroke-dasharray="609.5"/></svg><div><span class="sm mute" id="rl">Pause</span><span class="big" id="rt"></span></div></div><p>Als Nächstes: <b>Satz ${k + 1}, ${setTxt(s, e)}</b></p><div class="grid2"><button data-a="rest30">+30 Sekunden</button><button class="go" data-a="restx">Weiter</button></div></div>`
    : `<div class="focus"><div class="stp"><button data-a="kg" data-n="-1" aria-label="Weniger Gewicht">−</button><div><input id="k${i}-${k}" data-f="kg" data-i="${i}" data-k="${k}" inputmode="decimal" autocomplete="off" aria-label="${kgLabel(e)}" value="${s.kg == null ? '' : de(s.kg).replace('.', '')}" placeholder="${e.kind === 'B' ? '0' : '–'}"><small>${kgLabel(e)}</small></div><button data-a="kg" data-n="1" aria-label="Mehr Gewicht">+</button></div>
    <div class="stp"><button data-a="rep" data-n="-1" data-i="${i}" data-k="${k}" aria-label="Eine weniger">−</button><div><input id="r${i}-${k}" data-f="reps" data-i="${i}" data-k="${k}" inputmode="numeric" autocomplete="off" aria-label="${unit(e)}" value="${s.reps ?? ''}" placeholder="–"><small class="lg">${e.id === 'plank' ? 'Sekunden' : 'Wiederholungen'}</small><small class="sh">${unit(e)}</small></div><button data-a="rep" data-n="1" data-i="${i}" data-k="${k}" aria-label="Eine mehr">+</button></div></div>
    <button class="main go" data-a="${s.ok ? 'fixed' : 'chk'}" data-i="${i}" data-k="${k}">${s.ok ? 'Korrektur übernehmen' : `Satz ${k + 1} abhaken`}</button>${s.ok ? `<button data-a="undo" data-k="${k}">Doch nicht gemacht</button>` : ''}`;
  return top + `<div class="pad lv"><div class="row top" style="align-items:start"><div><p class="mute sm" style="margin:0">Übung ${i + 1} von ${n}${en.later ? ', zurückgestellt' : ''}</p><h1>${esc(e.name)}</h1></div><div style="width:58px;flex:none">${bodyFig(e.prim, e.sec, sideOf(e.prim))}</div></div>
  ${!d.rest && en.hint ? `<p class="hint ${en.type === 'up' ? 'up' : ''}">${esc(en.hint)}</p>` : ''}${chips}${focus}
  <div class="act"><button data-a="flow">Ablauf</button>${fin ? '<button data-a="wrap">Abschluss</button>' : '<button data-a="later">Später</button>'}<button data-a="swap" data-i="${i}">Tauschen</button><button data-a="info" data-ex="${esc(en.ex)}">Anleitung</button></div><div class="row" style="justify-content:center;gap:22px"><button class="link sm" data-a="setadd" data-i="${i}">Satz dazu</button>${en.sets.length > 1 && !en.sets[en.sets.length - 1].ok ? `<button class="link sm" data-a="setdel" data-i="${i}">Satz weg</button>` : ''}</div></div>`;
}
function flowDlg() {
  show(`<div class="row top"><h2 style="margin:0">Ablauf</h2>${closeBtn}</div><p class="mute">Gerät belegt? Spring einfach zu einer anderen Übung. Deine Sätze bleiben gespeichert.</p><ul class="list">${draft.entries.map((en, i) => {
    const e = exOf(en.ex), n = en.sets.filter(s => s.ok).length, ok = done(en);
    return `<li class="${i === draft.open ? 'cur' : ''}"><div class="row top"><button class="item" data-a="jump" data-i="${i}"><span class="n ${ok ? 'ok' : en.later ? 'wait' : ''}">${ok ? '✓' : i + 1}</span><span class="g"><b>${esc(e.name)}</b><span class="mute sm">${ok ? 'Fertig' : en.later ? `Zurückgestellt, ${n} von ${en.sets.length} Sätzen` : `${n} von ${en.sets.length} Sätzen`}</span></span></button>${n ? '' : `<button class="x" data-a="enDel" data-i="${i}" aria-label="${esc(e.name)} heute auslassen">✕</button>`}</div></li>`
  }).join('')}</ul><div class="grid2" style="margin-top:14px"><button data-a="addLive">Übung dazu</button><button data-a="discard">Verwerfen</button></div>`);
}
function libList() {
  const q = V.q.trim().toLowerCase(), used = new Set(Object.keys(DAYS).flatMap(d => items(d).map(i => i.ex)));
  const busy = V.pick?.to === 'swap' || V.pick?.to === 'live' ? (draft?.entries || []).map(e => e.ex) : [];
  const l = allEx().filter(e => !busy.includes(e.id) && (!V.mus || e.prim.includes(V.mus)) && (!V.kind || e.kind === V.kind) && (!q || (e.name + ' ' + KINDS[e.kind] + ' ' + e.prim.map(m => MUSCLES[m]?.[0]).join(' ')).toLowerCase().includes(q)));
  return l.length ? l.map(e => `<li><button class="item" data-a="${V.pick ? 'choose' : 'info'}" data-ex="${esc(e.id)}"><span><b>${esc(e.name)}</b><span class="mute sm">${KINDS[e.kind] || ''}, ${e.prim.map(m => MUSCLES[m]?.[0]).join(', ')}</span></span><span class="sm mute" style="flex:none">${used.has(e.id) ? 'im Plan' : 'neu'}</span></button></li>`).join('') : '<li>Keine Übung gefunden. Du kannst sie unten selbst anlegen.</li>';
}
const opts = (o, sel, first) => `<option value="">${first}</option>` + Object.entries(o).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${Array.isArray(v) ? v[0] : v}</option>`).join('');
function vLib() {
  const tiles = !V.pick && !V.mus && !V.q && !V.kind && !V.all;
  const back = V.pick ? '<button data-a="unpick">Abbrechen</button>' : tiles ? '' : '<button data-a="libHome">‹ Muskeln</button>';
  return `<div class="pad"><div class="row top"><h1>${V.pick ? 'Übung auswählen' : V.mus ? MUSCLES[V.mus][0] : 'Übungen'}</h1>${back}</div>
  ${tiles ? `<p class="mute" style="margin:8px 0 14px">Welchen Muskel willst du trainieren?</p><div class="grid3">${Object.keys(MUSCLES).map(m => `<button class="mt" data-a="mus" data-m="${m}">${bodyFig([m], [], m in F ? 'f' : 'b')}${MUSCLES[m][0]}</button>`).join('')}</div><div class="grid2" style="margin-top:14px"><button data-a="libAll">Alle ansehen</button><button data-a="own">Eigene anlegen</button></div>`
  : `<div style="margin-top:14px"><input id="q" type="search" placeholder="Suchen, zum Beispiel Rudern" aria-label="Übung suchen" value="${esc(V.q)}"></div>
  <div class="grid2" style="margin:10px 0 14px"><select id="fm" aria-label="Muskelgruppe">${opts(MUSCLES, V.mus, 'Alle Muskeln')}</select><select id="fk" aria-label="Gerät">${opts(KINDS, V.kind, 'Alle Geräte')}</select></div>
  <ul class="list" id="lib">${libList()}</ul><button data-a="own" style="margin-top:14px">Eigene Übung anlegen</button>`}</div>`;
}
const fig = (set, x, v, title) => `<g transform="translate(${x} 0)">${[1, -1].map(s => `<g transform="scale(${s} 1)"><path class="o" d="${OUT}"/>${Object.entries(set).map(([m, p]) => `<path class="s${state(m, v[m])}" d="${p}" data-a="musDlg" data-m="${m}" style="cursor:pointer"><title>${MUSCLES[m][0]}</title></path>`).join('')}</g>`).join('')}<text y="436" text-anchor="middle" fill="currentColor" font-size="15">${title}</text></g>`;
const basisNow = () => V.basis || (workouts().length ? '7' : 'plan');
function vMus() {
  const has = workouts().length, b = basisNow(), v = volume(b), g = gaps(v), none = b !== 'plan' && !has;
  const row = m => `<button class="mrow" data-a="musDlg" data-m="${m}"><span>${MUSCLES[m][0]}</span><b>${de(Math.round(v[m] * 2) / 2)} von ${MUSCLES[m][1]}</b><span class="track"><i class="s${state(m, v[m])}" style="width:${Math.min(100, v[m] / MUSCLES[m][1] * 100)}%"></i></span></button>`;
  const ord = Object.keys(MUSCLES).sort((x, y) => v[x] / MUSCLES[x][1] - v[y] / MUSCLES[y][1]);
  return banner() + `<div class="pad"><h1>${none ? 'Noch keine Trainings getrackt' : g.length ? 'Am meisten fehlt: ' + MUSCLES[g[0]][0] : 'Alle Muskeln im Ziel'}</h1>
  <div class="chips">${[['plan', 'Plan'], ['7', '7 Tage'], ['4w', '4 Wochen']].map(([k, t]) => `<button data-a="basis" data-b="${k}" aria-pressed="${k === b}">${t}</button>`).join('')}</div>
  <div class="map"><svg class="body" viewBox="0 0 330 444" role="img" aria-label="Körperkarte, Werte stehen in der Liste darunter">${fig(F, 82, v, 'Vorn')}${fig(B, 248, v, 'Hinten')}</svg></div>
  <p class="sm mute" style="text-align:center;margin:10px auto">Tippe auf einen Muskel. Rot ist zu wenig, Gelb ausbaufähig, Grün im Ziel.</p>
  <h2 class="sec">${b === 'plan' ? 'Sätze pro Woche laut Plan' : b === '7' ? 'Sätze in 7 Tagen' : 'Sätze pro Woche im Schnitt'}</h2>${ord.slice(0, 4).map(row).join('')}
  <details><summary style="min-height:44px;cursor:pointer;font-weight:600;padding-top:10px">Alle Muskeln anzeigen</summary>${ord.slice(4).map(row).join('')}</details>
  <details class="sm mute"><summary style="min-height:44px;cursor:pointer;padding-top:10px">Woher kommen die Ziele?</summary><p>Das American College of Sports Medicine nennt 2026 <a href="https://acsm.org/resistance-training-guidelines-update-2026/">etwa 10 Sätze pro Muskelgruppe und Woche</a> für Muskelaufbau und empfiehlt, jede große Gruppe mindestens zweimal pro Woche zu trainieren. Die 6 Sätze für kleine Muskeln sind meine Orientierung, weil sie bei anderen Übungen mitarbeiten. Hilfsmuskeln zählen halb. „Plan“ rechnet jeden Trainingstag einmal pro Woche.</p></details></div>`;
}
function musDlg(m) {
  const v = volume(basisNow())[m], used = new Set(Object.keys(DAYS).flatMap(d => items(d).map(i => i.ex))), l = allEx().filter(e => e.prim.includes(m)).sort((a, b) => used.has(b.id) - used.has(a.id)).slice(0, 6);
  show(`<div class="row top"><h2 style="margin:0">${MUSCLES[m][0]}</h2>${closeBtn}</div><p>${de(Math.round(v * 2) / 2)} von ${MUSCLES[m][1]} Sätzen pro Woche. ${['Hier lohnt sich eine zusätzliche Übung.', 'Fast da, ein paar Sätze mehr wären gut.', 'Im Ziel.'][state(m, v)]}</p><ul class="list">${l.map(e => `<li><button class="item" data-a="info" data-ex="${esc(e.id)}"><span class="g"><b>${esc(e.name)}</b><span class="mute sm">${KINDS[e.kind]}${used.has(e.id) ? ', im Plan' : ''}</span></span><span class="ar">›</span></button></li>`).join('')}</ul>`);
}
function vHist() {
  const ws = workouts(), exs = [...new Set(ws.flatMap(w => (w.entries || []).map(e => e.ex)))].sort((a, b) => exOf(a).name.localeCompare(exOf(b).name, 'de')); const sel = exs.includes(V.prog) ? V.prog : exs[0];
  return banner() + `<div class="pad"><div class="row top"><h1>Verlauf</h1><button data-a="data">${LOCAL ? 'Sicherung' : 'Umzug'}</button></div>${!ws.length ? `<p style="margin-top:12px">Nach deinem ersten Training siehst du hier jede Einheit und wie sich deine Gewichte entwickeln.</p><button class="main" data-a="home">Training auswählen</button>` : `
  <div class="chips"><button data-a="hist" data-h="liste" aria-pressed="${V.hist === 'liste'}">Trainings</button><button data-a="hist" data-h="prog" aria-pressed="${V.hist === 'prog'}">Entwicklung</button></div>${V.hist === 'prog' ? `<div><select id="prog" aria-label="Übung">${exs.map(x => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(exOf(x).name)}</option>`).join('')}</select><div style="margin-top:10px">${progress(sel)}</div></div>` : `<div><ul class="list">${ws.slice(0, 100).map(w => `<li><details><summary style="min-height:44px;cursor:pointer"><b>${fmt(w.date)}, ${esc(DAYS[w.day]?.name)}</b><br><span class="mute sm">${(w.entries || []).length} ${(w.entries || []).length === 1 ? 'Übung' : 'Übungen'}, ${(w.entries || []).reduce((s, e) => s + e.sets.length, 0)} Sätze${w.min ? `, ${w.min} Min.` : ''}</span></summary>${(w.entries || []).map(en => `<div class="row top sm" style="padding:4px 0"><span>${esc(exOf(en.ex).name)}</span><b>${esc(valText(en.sets.map(s => s.kg), en.sets.map(s => s.reps), exOf(en.ex)))}</b></div>`).join('')}<div class="row" style="margin-top:8px"><button data-a="wedit" data-id="${esc(w.id)}">Bearbeiten</button><button data-a="wdel" data-id="${esc(w.id)}">Löschen</button></div></details></li>`).join('')}</ul></div>`}`}</div>`;
}
function progress(ex) {
  const e = exOf(ex), h = history(ex).slice(0, 12); if (!h.length) return '';
  const val = x => { const t = Math.max(...x.sets.map(s => s.kg || 0)); return t || Math.max(...x.sets.map(s => s.reps || 0)) }, max = Math.max(1, ...h.map(val));
  return h.map(x => `<div class="prog"><span>${toDate(x.date).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', year: '2-digit' })}</span><span><i style="width:${val(x) / max * 100}%"></i></span><b>${esc(valText(x.sets.map(s => s.kg), x.sets.map(s => s.reps), e))}</b></div>`).join('');
}
// Eine Adresse je Ansicht, damit auch die Zurück-Geste des Handys funktioniert
const hashOf = () => V.tab !== 'training' ? V.tab : V.live && draft ? 'live' : V.day ? 'tag-' + V.day : 'training';
function render() {
  const y = app.scrollTop, live = V.live && draft;
  if (V.live && !draft) V.live = false;
  app.innerHTML = V.tab === 'uebungen' ? vLib() : V.tab === 'muskeln' ? vMus() : V.tab === 'verlauf' ? vHist() : live ? (draft.editing ? vEdit() : vLive()) : V.day ? vDay() : vHome();
  document.querySelectorAll('nav a').forEach(a => a.hash === '#' + V.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  app.scrollTop = y; tick();
  const h = hashOf(), now = location.hash.slice(1); if (V.tab && !now.startsWith('w--') && now !== h && (now || h !== 'training')) location.hash = h;
}
const go = o => { Object.assign(V, o); render(); app.scrollTop = 0 };
// Tippen auf einen Bereich führt immer zu seiner Startseite, auch wenn er schon offen ist. Ein laufendes Training bleibt im Entwurf.
const toTab = tab => { if (dlg.open) dlg.close(); go({ tab, live: false, day: null, edit: false, extra: tab === 'training' ? [] : V.extra, pick: null, mus: '', q: '', kind: '', all: false }) };

/* ---------- Pausentimer ---------- */
const mmss = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
function tick() {
  const run = draft && !draft.editing, onLive = V.live && V.tab === 'training'; bar.hidden = !draft || onLive; if (!draft) { bar.textContent = ''; return }
  const r = run && draft.rest, left = r ? Math.ceil((r.end - Date.now()) / 1000) : 0, el = $('#el');
  if (el) el.textContent = draft.entries.some(e => e.sets.some(s => s.ok)) ? mmss(Math.max(0, Math.floor((Date.now() - draft.start) / 1000))) : 'bereit';
  if (!bar.hidden) {
    const t = run ? exOf(draft.entries[draft.open]?.ex ?? draft.entries[0]?.ex).name : 'Training bearbeiten';
    if (bar.dataset.t !== t || !bar.firstChild) { bar.dataset.t = t; bar.innerHTML = `<button data-a="resume"><span><b>${run ? '<span class="dot"></span>Live' : 'Offen'}</b>${esc(t)}</span><span class="big" id="bt"></span></button>` }
    $('#bt').textContent = r && left > 0 ? mmss(left) : '›';
  }
  if (r && $('#rt')) { $('#rt').textContent = left > 0 ? mmss(left) : 'Los!'; $('#rl').textContent = left > 0 ? 'Pause' : 'Pause vorbei'; $('#rr').style.strokeDashoffset = 609.5 * (1 - Math.max(0, left) / r.len) }
  if (r && left <= 0 && !r.rang) { r.rang = true; beep(); try { navigator.vibrate?.(300) } catch {} }
}
setInterval(tick, 500);
function beep() { if (!audio) return; try { [0, .25].forEach(t => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = .15; o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .15) }) } catch {} }

/* ---------- Dialoge ---------- */
const show = html => { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0 };
const closeBtn = '<button type="button" class="x" data-a="close" aria-label="Schließen">✕</button>';
function info(ex) {
  const e = exOf(ex), it = planItem(ex), c = cfg(e, it), g = guess(e, c), h = history(ex), alt = allEx().filter(x => x.id !== ex && e.prim[0] && x.prim.includes(e.prim[0])).slice(0, 4);
  show(`<div class="row top"><h2 style="margin:0">${esc(e.name)}</h2>${closeBtn}</div><div style="height:150px;margin:10px 0">${bodyFig(e.prim, e.sec).replace('class="body"', 'class="body" style="width:100%;height:100%"')}</div><p class="mute">${KINDS[e.kind] || ''}. Trainiert ${e.prim.map(m => MUSCLES[m]?.[0]).join(', ')}${e.sec.length ? ', unterstützt von ' + e.sec.map(m => MUSCLES[m]?.[0]).join(', ') : ''}.</p>
  ${e.how.length ? `<h3>So geht's</h3><ol>${e.how.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}${e.avoid ? `<h3>Häufiger Fehler</h3><p>${esc(e.avoid)}</p>` : ''}
  <h3>Gewicht</h3><p>${it || h.length ? esc(suggest(ex, it).text) : g ? `Grobe Schätzung aus „${esc(g.from)}“: etwa <b>${de(g.kg)} kg</b>${e.kind === 'KH' ? ' pro Hantel' : ''}. Beginne lieber leichter und prüf es im ersten Satz.` : 'Dafür gibt es noch keinen Vergleichswert. Mach einen Testsatz mit leichtem Gewicht und rechne dein Arbeitsgewicht aus.'}</p>
  ${e.id === 'plank' ? '' : `<details ${it || h.length || g ? '' : 'open'}><summary style="min-height:44px;cursor:pointer;font-weight:600">Startgewicht ausrechnen</summary><p class="sm mute">Wähle ein Gewicht, das du sauber etwa 8 bis 12 Mal schaffst, und stopp kurz bevor nichts mehr geht.</p><div class="grid2"><label>Testgewicht (kg)<input id="tk" inputmode="decimal" autocomplete="off"></label><label>Geschaffte Wdh.<input id="tr" inputmode="numeric" autocomplete="off"></label></div><p id="tout" data-lo="${c.lo}" data-hi="${c.hi}" data-step="${c.step}" role="status"></p></details>`}
  ${h.length ? `<h3>Zuletzt</h3>${progress(ex)}` : ''}
  ${it ? '' : `<h3 style="margin-top:14px">In den Plan</h3><div class="row" style="margin-top:8px">${Object.keys(DAYS).map(d => `<button data-a="toplan" data-d="${d}" data-ex="${esc(ex)}">${DAYS[d].name}</button>`).join('')}</div>`}
  ${alt.length ? `<h3 style="margin-top:18px">Alternativen</h3><ul class="list" style="margin-top:8px">${alt.map(a => `<li><button class="item" data-a="info" data-ex="${esc(a.id)}"><b>${esc(a.name)}</b><span class="sm mute">${KINDS[a.kind]}</span></button></li>`).join('')}</ul>` : ''}
  ${custom.some(x => x.id === ex) ? `<button data-a="ownDel" data-ex="${esc(ex)}" style="margin-top:14px">Eigene Übung löschen</button>` : ''}`);
}
function ownForm() {
  show(`<form id="own"><div class="row top"><h2 style="margin:0">Eigene Übung</h2>${closeBtn}</div><label>Name<input id="on" required maxlength="60"></label><div class="grid2"><label>Gerät<select id="ok">${opts(KINDS, 'T', 'Auswählen')}</select></label><label>Hauptmuskel<select id="om" required>${opts(MUSCLES, '', 'Auswählen')}</select></label></div><label>Notiz zur Ausführung<input id="oh" maxlength="300"></label><button class="main">Speichern</button></form>`);
}
function cfgForm(i) {
  const it = items(V.day)[i], c = cfg(exOf(it.ex), it), k = it.kg || [];
  show(`<form id="cfg" data-i="${i}"><div class="row top"><h2 style="margin:0">${esc(exOf(it.ex).name)}</h2>${closeBtn}</div><div class="grid2"><label>Sätze<input id="cn" inputmode="numeric" value="${c.n}"></label><label>Gewichtsschritt (kg)<input id="cs" inputmode="decimal" value="${de(c.step)}"></label><label>${unit(exOf(it.ex))} von<input id="cl" inputmode="numeric" value="${c.lo}"></label><label>${unit(exOf(it.ex))} bis<input id="ch" inputmode="numeric" value="${c.hi}"></label></div>
  ${history(it.ex).length ? '' : `<label>Aktuelles Gewicht je Satz, mit Leerzeichen getrennt<input id="ck" inputmode="text" value="${k.map(x => de(x).replace('.', '')).join(' ')}"></label><label>Aktuelle ${unit(exOf(it.ex))} je Satz<input id="cr" inputmode="text" value="${(it.reps || []).map(x => x ?? '').join(' ').trim()}"></label>`}<p id="cerr" role="alert"></p><button class="main">Speichern</button></form>`);
}
function ask(text, a, label) { show(`<h2>${text}</h2><div class="row"><button class="main" data-a="${a}">${label}</button><button type="button" data-a="close">Zurück</button></div>`) }

/* ---------- Aktionen ---------- */
function finish() {
  const en = draft.entries.map(e => ({ ex: e.ex, sets: e.sets.filter(s => s.ok).map(({ kg, reps }) => ({ kg: kg ?? 0, reps })) })).filter(e => e.sets.length);
  if (!en.length) { dlg.close(); toast('Hake zuerst mindestens einen Satz ab. Verwerfen kannst du das Training unter Ablauf.'); return }
  const w = { id: draft.id, day: draft.day, date: draft.date, start: draft.start, entries: en }; w.min = draft.editing ? draft.min || null : Math.max(1, Math.round((Date.now() - draft.start) / 60000)); if (w.min > 300) w.min = null;
  outbox = outbox.filter(x => x.id !== w.id).concat(w); LS.set('gym-outbox', outbox); const ed = draft.editing; clearDraft(); dlg.close();
  V.extra = []; go({ live: false, day: null, tab: 'verlauf', prog: en[0].ex, hist: 'liste' }); flush();
  const n = en.reduce((s, e) => s + e.sets.length, 0); toast(ed ? 'Änderungen gespeichert.' : `Geschafft! ${n} ${n === 1 ? 'Satz' : 'Sätze'} eingetragen.`);
}
const pickTo = p => { if (dlg.open) dlg.close(); V.pick = p; V.q = ''; V.mus = p.mus || ''; V.kind = ''; V.tab = 'uebungen'; render(); app.scrollTop = 0 };
const back = () => { V.pick = null; V.q = V.mus = V.kind = ''; V.tab = 'training'; render() };
const newItem = ex => { const g = guess(exOf(ex)); return g ? { ex, n: 3, kg: [g.kg, g.kg, g.kg], reps: [null, null, null] } : { ex, n: 3 } };
const A = {
  close: () => dlg.close(), home: () => go({ tab: 'training', day: null, live: false, edit: false, extra: [], show: V.day || '' }),
  resume: () => { if (dlg.open) dlg.close(); go({ tab: 'training', live: true, pick: null }) }, showDay: b => { V.show = b.dataset.d; render() }, toMus: () => { V.basis = 'plan'; toTab('muskeln') }, ideas: () => { V.idea = 0; ideaDlg() }, nextIdea: () => { V.idea++; ideaDlg() }, musDlg: b => musDlg(b.dataset.m), hist: b => { V.hist = b.dataset.h; render() }, libAll: () => { V.all = true; render() }, libHome: () => go({ all: false, mus: '', q: '', kind: '' }), flow: flowDlg, day: b => go({ day: b.dataset.d, edit: false, extra: [] }), edit: () => go({ edit: !V.edit }),
  info: b => info(b.dataset.ex), cfg: b => cfgForm(+b.dataset.i), own: ownForm,
  up: b => editPlan(p => { const l = p.days[V.day], i = +b.dataset.i;[l[i - 1], l[i]] = [l[i], l[i - 1]] }),
  down: b => editPlan(p => { const l = p.days[V.day], i = +b.dataset.i;[l[i + 1], l[i]] = [l[i], l[i + 1]] }),
  del: b => { const old = copy(plan); if (editPlan(p => p.days[V.day].splice(+b.dataset.i, 1))) toast('Übung aus dem Plan entfernt.', 'Rückgängig', () => savePlan(old)) },
  fix: b => editPlan(p => { const it = p.days[V.day][+b.dataset.i]; it.ex = b.dataset.ex; delete it.check; delete it.lo; delete it.hi; delete it.step }),
  pickfix: b => pickTo({ to: 'fix', i: +b.dataset.i }), add: () => pickTo({ to: 'plan' }), addLive: () => pickTo({ to: 'live' }),
  swap: b => pickTo({ to: 'swap', i: +b.dataset.i, mus: exOf(draft.entries[+b.dataset.i].ex).prim[0] }), unpick: back,
  choose: b => {
    const ex = b.dataset.ex, p = V.pick;
    if (p.to === 'plan') { if (items(V.day).some(i => i.ex === ex)) return toast('Diese Übung steht schon in diesem Tag.'); editPlan(q => q.days[V.day].push(newItem(ex))) }
    if (p.to === 'fix') editPlan(q => { const it = q.days[V.day][p.i]; it.ex = ex; delete it.check; delete it.lo; delete it.hi; delete it.step });
    if (p.to === 'live' && draft) { draft.entries.push(entry(ex, planItem(ex))); draft.open = draft.entries.length - 1; draft.sel = null; draft.rest = null; saveDraft() }
    if (p.to === 'swap' && draft) { const old = draft.entries[p.i], ok = old.sets.filter(s => s.ok); if (ok.length) { old.sets = ok; draft.entries.splice(p.i + 1, 0, entry(ex, planItem(ex))) } else draft.entries[p.i] = entry(ex, planItem(ex)); draft.open = p.i + (ok.length ? 1 : 0); draft.sel = null; draft.rest = null; saveDraft() }
    back();
  },
  toplan: b => { const d = b.dataset.d || V.day; if (editPlan(p => p.days[d].push(newItem(b.dataset.ex)))) { if (dlg.open) dlg.close(); toast(`${exOf(b.dataset.ex).name} steht jetzt im Tag ${DAYS[d].name}.`) } },
  extra: b => { const ex = b.dataset.ex; V.extra = V.extra.some(x => x.ex === ex) ? V.extra.filter(x => x.ex !== ex) : V.extra.concat({ ex, swap: b.dataset.swap }); render(); if (dlg.open) ideaDlg() },
  jump: b => { const i = +b.dataset.i; draft.open = i; draft.sel = null; draft.look = true; if (draft.entries[i]) draft.entries[i].later = false; draft.rest = null; saveDraft(); if (dlg.open) dlg.close(); go({ live: true }) },
  wrap: () => { draft.look = false; saveDraft(); go({}) },
  later: () => { const i = draft.open, n = nextOpen(i, i); if (n < 0) return toast('Das ist deine letzte offene Übung.'); if (!done(draft.entries[i])) draft.entries[i].later = true; draft.open = n; draft.sel = null; saveDraft(); go({}); toast(`Zurückgestellt. Weiter mit ${exOf(draft.entries[n].ex).name}.`) },
  sel: b => { draft.sel = +b.dataset.k; draft.rest = null; saveDraft(); render() },
  fixed: () => { draft.sel = null; draft.look = false; const i = draft.open; if (done(draft.entries[i])) { const n = nextOpen(i); if (n >= 0) draft.open = n } saveDraft(); render(); toast('Satz korrigiert.') },
  undo: b => { draft.entries[draft.open].sets[+b.dataset.k].ok = false; draft.sel = null; saveDraft(); render() },
  kg: b => { const en = draft.entries[draft.open], e = exOf(en.ex), k0 = en.sets.findIndex(s => !s.ok), k = draft.sel ?? Math.max(0, k0), s = en.sets[k], old = s.kg; s.kg = Math.max(0, (old ?? 0) + cfg(e, planItem(en.ex)).step * +b.dataset.n); en.sets.forEach((x, q) => { if (q > k && !x.ok && x.kg === old) x.kg = s.kg }); saveDraft(); render() },
  start: () => {
    if (draft) return ask('Es läuft noch ein anderes Training.', 'resume2', 'Dorthin wechseln');
    const en = items(V.day).map(i => { const s = V.extra.find(x => x.swap === i.ex); return s ? entry(s.ex) : entry(i.ex, i) }); V.extra.filter(x => !x.swap).forEach(x => en.push(entry(x.ex)));
    draft = { id: uid(), day: V.day, date: iso(), start: Date.now(), entries: en, open: 0 }; saveDraft(); go({ live: true, extra: [] });
  },
  resume2: () => { dlg.close(); go({ live: true }) },
  open: b => { draft.open = draft.open === +b.dataset.i ? -1 : +b.dataset.i; saveDraft(); render() },
  rep: b => { const s = draft.entries[+b.dataset.i].sets[+b.dataset.k]; s.reps = Math.max(0, (s.reps ?? 0) + +b.dataset.n); saveDraft(); render() },
  kgall: b => { const en = draft.entries[+b.dataset.i], st = cfg(exOf(en.ex), planItem(en.ex)).step; en.sets.forEach(s => { if (!s.ok) s.kg = Math.max(0, (s.kg ?? 0) + st * +b.dataset.n) }); saveDraft(); render() },
  setadd: b => { const s = draft.entries[+b.dataset.i].sets; s.push({ ...s[s.length - 1], ok: false }); saveDraft(); render() },
  setdel: b => { draft.entries[+b.dataset.i].sets.pop(); saveDraft(); render() },
  enDel: b => { const i = +b.dataset.i, old = draft.entries.splice(i, 1)[0], id = draft.id; if (i < draft.open) draft.open--; draft.sel = null; draft.open = Math.max(0, Math.min(draft.open, draft.entries.length - 1)); saveDraft(); render(); if (dlg.open) flowDlg(); toast('Übung für heute ausgelassen.', 'Rückgängig', () => { if (draft?.id === id) { draft.entries.splice(i, 0, old); if (i <= draft.open && draft.entries.length > 1) draft.open++; saveDraft(); render(); if (dlg.open) flowDlg() } }) },
  chk: b => {
    const i = +b.dataset.i, k = +b.dataset.k, en = draft.entries[i], s = en.sets[k], e = exOf(en.ex);
    if (!s.ok) {
      if (s.kg == null && e.kind !== 'B') { $(`#k${i}-${k}`).focus(); return toast('Trag noch das Gewicht ein.') }
      if (!s.reps) { $(`#r${i}-${k}`).focus(); return toast(`Trag noch die ${unit(e)} ein.`) }
      if (!draft.editing) { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume() } catch {} if (!draft.entries.some(x => x.sets.some(y => y.ok))) draft.start = Date.now(); const len = e.prim.length + e.sec.length > 2 ? 120 : 75; draft.rest = { end: Date.now() + len * 1000, len } }
      const n = en.sets[k + 1]; if (n && !n.ok) { n.kg ??= s.kg; n.reps ??= s.reps }
    }
    s.ok = !s.ok;
    if (!draft.editing) { draft.sel = null; if (done(en)) { en.later = false; draft.look = false; const n = nextOpen(i); if (n >= 0) draft.open = n; else draft.rest = null } saveDraft(); render(); app.scrollTop = 0; return }
    if (s.ok && en.sets.every(x => x.ok)) { const n = draft.entries.findIndex(x => x.sets.some(y => !y.ok)); if (n >= 0) { draft.open = n; saveDraft(); render(); $('#en' + n)?.scrollIntoView({ block: 'nearest' }); return } }
    saveDraft(); render();
  },
  finish: () => { const n = draft.entries.reduce((a, e) => a + e.sets.filter(s => !s.ok).length, 0); n ? ask(`${n} ${n === 1 ? 'Satz ist' : 'Sätze sind'} nicht abgehakt und ${n === 1 ? 'wird' : 'werden'} nicht gespeichert.`, 'finish2', draft.editing ? 'Trotzdem speichern' : 'Training beenden') : finish() },
  finish2: finish, discard: () => ask(draft.editing ? 'Änderungen verwerfen?' : 'Training wirklich verwerfen?', 'discard2', 'Verwerfen'),
  discard2: () => { clearDraft(); dlg.close(); go({ live: false, day: null }) },
  rest30: () => { const r = draft.rest; r.end = Math.max(r.end, Date.now()) + 30000; r.len = Math.max(r.len, (r.end - Date.now()) / 1000); r.rang = false; saveDraft(); tick() }, restx: () => { draft.rest = null; saveDraft(); render() },
  basis: b => { V.basis = b.dataset.b; render() }, mus: b => go({ mus: b.dataset.m }),
  wedit: b => { if (draft) return toast('Beende zuerst dein laufendes Training.'); const w = copy(workouts().find(w => w.id === b.dataset.id)); draft = { ...w, editing: true, open: 0, entries: w.entries.map(e => ({ ex: e.ex, sets: e.sets.map(s => ({ ...s, ok: true })) })) }; saveDraft(); V.live = true; V.tab = 'training'; render(); app.scrollTop = 0 },
  wdel: b => {
    const w = copy(workouts().find(w => w.id === b.dataset.id)); if (!stored.some(x => x.id === w.id)) { outbox = outbox.filter(x => x.id !== w.id); LS.set('gym-outbox', outbox); render() }
    else if (!db || dbState === 'aus') return toast('Löschen geht gerade nicht, der Speicher ist nicht erreichbar.');
    else { outbox = outbox.filter(x => x.id !== w.id); LS.set('gym-outbox', outbox); stored = stored.filter(x => x.id !== w.id); render(); write('w' + w.id, () => db.doc('workouts/' + w.id).delete()).catch(() => { stored.push(w); render(); toast('Das Training wurde nicht gelöscht.') }) }
    toast('Training gelöscht.', 'Rückgängig', async () => { await (chain['w' + w.id] || Promise.resolve()).catch(() => {}); outbox = outbox.concat(w); LS.set('gym-outbox', outbox); render(); flush() });
  },
  ownDel: b => { const ex = b.dataset.ex; if (planItem(ex) || history(ex).length) return toast('Diese Übung steckt noch in deinem Plan oder Verlauf.'); write('c', () => db.doc('custom/' + ex).delete()).then(() => dlg.close(), () => toast('Löschen hat nicht geklappt.')) }
};
document.addEventListener('click', e => { const a = e.target.closest('nav a'); if (a) { e.preventDefault(); return toTab(a.hash.slice(1)) } if (e.target === dlg) return dlg.close(); const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a]?.(b) });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f && draft) { const s = draft.entries[+t.dataset.i].sets[+t.dataset.k], n = num(t.value); s[t.dataset.f] = t.dataset.f === 'reps' && n != null ? Math.round(n) : n; saveDraft() }
  if (t.id === 'wdate' && t.value && draft) { draft.date = t.value; saveDraft() }
  if (t.id === 'q') { V.q = t.value; $('#lib').innerHTML = libList() }
  if (t.id === 'tk' || t.id === 'tr') {
    const o = $('#tout'), kg = num($('#tk').value), r = num($('#tr').value), step = +o.dataset.step;
    o.textContent = !kg || !r ? '' : r > 20 ? 'Das Testgewicht ist zu leicht für eine brauchbare Rechnung. Nimm mehr und teste noch einmal.' : `Starte mit etwa ${de(round(e1(kg, r) / (1 + ((+o.dataset.lo + +o.dataset.hi) / 2 + 2) / 30), step))} kg für ${o.dataset.lo} bis ${o.dataset.hi} Wiederholungen. Zwei sollten am Ende noch drin sein.`;
  }
});
document.addEventListener('change', e => { const t = e.target; if (t.id === 'fm') { V.mus = t.value; $('#lib').innerHTML = libList() } if (t.id === 'fk') { V.kind = t.value; $('#lib').innerHTML = libList() } if (t.id === 'prog') { V.prog = t.value; render() } if (t.dataset.f === 'kg' && draft && !draft.editing) { const l = draft.entries[+t.dataset.i].sets, old = num(t.dataset.old), v = l[+t.dataset.k].kg; l.forEach((x, q) => { if (q > +t.dataset.k && !x.ok && x.kg === old) x.kg = v }); saveDraft() } });
document.addEventListener('focusin', e => { if (e.target.dataset?.f) { e.target.dataset.old = e.target.value; e.target.select() } });
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target;
  if (f.id === 'rest') return void takeBackup($('#rt2').value);
  if (f.id === 'own') {
    if (!db) return toast('Der Speicher ist gerade nicht erreichbar.'); const kind = $('#ok').value || 'T', name = $('#on').value.trim(); if (!name) return;
    const x = { name, kind, prim: [$('#om').value], sec: [], lo: 8, hi: 12, step: kind === 'KH' ? 2 : 2.5, how: $('#oh').value.trim() ? [$('#oh').value.trim()] : [], avoid: '' }, id = 'c-' + uid();
    db.doc('custom/' + id).set(x).then(() => { if (!custom.some(c => c.id === id)) custom.push({ ...x, id }); dlg.close(); render(); toast('Übung angelegt.') }, () => toast('Die Übung wurde nicht gespeichert.'));
  }
  if (f.id === 'cfg') {
    const n = num($('#cn').value), lo = num($('#cl').value), hi = num($('#ch').value), step = num($('#cs').value);
    if (!(n >= 1 && n <= 10 && lo >= 1 && hi >= lo && step > 0)) { $('#cerr').textContent = 'Bitte prüf die Zahlen: 1 bis 10 Sätze, „bis“ mindestens so groß wie „von“, Schritt über 0.'; return }
    const ls = id => $(id)?.value.trim().split(/\s+/).map(num).filter(x => x != null), kg = ls('#ck'), reps = ls('#cr');
    if (editPlan(p => { const it = p.days[V.day][+f.dataset.i]; Object.assign(it, { n: Math.round(n), lo: Math.round(lo), hi: Math.round(hi), step }); if (kg) { it.kg = kg.length ? Array.from({ length: it.n }, (_, k) => kg[k] ?? kg[kg.length - 1]) : []; it.reps = it.kg.map((_, k) => reps[k] ?? reps[reps.length - 1] ?? null) } })) dlg.close();
  }
});
/* ---------- Sicherung und Umzug ---------- */
const backup = () => JSON.stringify({ app: 'mein-workout', v: 1, at: new Date().toISOString(), plan, workouts: workouts(), custom, draft });
function dataDlg() {
  if (!(conf.plan && conf.workouts && conf.custom)) return toast('Deine Daten sind noch nicht vollständig geladen. Versuch es gleich noch einmal.');
  const n = workouts().length, what = `Dein Plan und ${n === 0 ? 'bisher kein Training' : n === 1 ? '1 Training' : n + ' Trainings'}`;
  show(LOCAL ? `<div class="row top"><h2 style="margin:0">Sicherung</h2>${closeBtn}</div><p>${what} liegen nur auf diesem Gerät. Speichere ab und zu eine Sicherung, am besten in iCloud Drive.</p><button class="main go" data-a="saveFile">Sicherung speichern</button><button data-a="restore" style="width:100%;margin-top:10px">Sicherung einspielen</button>`
    : `<div class="row top"><h2 style="margin:0">Umzug in die Web-App</h2>${closeBtn}</div><p>${what}${n || plan ? ' sind bereit' : ''}. Kopiere alles und füge es in der neuen App unter „Plan übernehmen“ ein.</p><button class="main go" data-a="copyAll">Alles kopieren</button><details style="margin-top:12px"><summary style="min-height:44px;cursor:pointer">Kopieren klappt nicht?</summary><p class="sm mute">Tippe in das Feld, wähle alles aus und kopiere es.</p><textarea id="bk" readonly rows="5">${esc(backup())}</textarea></details>`);
}
const restoreDlg = () => show(`<form id="rest"><div class="row top"><h2 style="margin:0">Plan übernehmen</h2>${closeBtn}</div><p>Öffne in Claude „Mein Workout“, dann Verlauf, Umzug und „Alles kopieren“. Füge es hier ein oder wähle eine gespeicherte Sicherung.</p><button type="button" class="main go" data-a="paste">Aus Zwischenablage einfügen</button><label style="margin-top:14px">Oder von Hand einfügen<textarea id="rt2" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea></label><label>Oder Datei wählen<input id="rf" type="file" accept=".json,application/json"></label><p id="rerr" role="alert"></p><button>Übernehmen</button></form>`);
// Nimmt nur bekannte Felder mit geprüften Werten an
function readBackup(text) {
  let o; try { o = JSON.parse(text.trim()) } catch { return null } if (o?.app !== 'mein-workout' || o.v !== 1) return null;
  const id = x => typeof x === 'string' && /^[\w-]{1,60}$/.test(x), str = (x, n = 300) => typeof x === 'string' ? x.slice(0, n) : '', arr = x => Array.isArray(x) ? x : [], n0 = (x, max = 2000) => typeof x === 'number' && x >= 0 && x <= max ? x : null, pos = (x, max) => n0(x, max) || undefined;
  const clean = x => JSON.parse(JSON.stringify(x)), day = d => typeof d === 'string' && Object.hasOwn(DAYS, d), date = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const cust = arr(o.custom).filter(c => id(c?.id) && str(c.name)).map(c => ({ id: c.id, name: str(c.name, 60), kind: Object.hasOwn(KINDS, c.kind) ? c.kind : 'B', prim: arr(c.prim).filter(m => Object.hasOwn(MUSCLES, m)), sec: [], lo: pos(c.lo, 999) || 8, hi: pos(c.hi, 999) || 12, step: pos(c.step, 100) || 2.5, how: arr(c.how).map(h => str(h)).filter(Boolean), avoid: str(c.avoid) })).filter(c => c.prim.length);
  const known = x => id(x) && (EX.some(e => e.id === x) || cust.some(c => c.id === x) || custom.some(c => c.id === x));
  const sets = l => arr(l).slice(0, 30).map(s => ({ kg: n0(s?.kg), reps: n0(s?.reps), ...(s?.ok != null ? { ok: !!s.ok } : {}) }));
  const p = o.plan?.days ? { days: Object.fromEntries(Object.keys(DAYS).map(d => [d, arr(o.plan.days[d]).filter(i => known(i?.ex)).map(i => clean({ ex: i.ex, n: Math.min(10, pos(i.n, 10) || 3), kg: arr(i.kg).map(x => n0(x)), reps: arr(i.reps).map(x => n0(x)), lo: pos(i.lo, 999), hi: pos(i.hi, 999), step: pos(i.step, 100), note: str(i.note) || undefined, check: arr(i.check).filter(known).length ? arr(i.check).filter(known) : undefined }))])) } : null;
  const work = w => ({ id: w.id, day: w.day, date: w.date, start: n0(w.start, 1e14) || 0, min: n0(w.min, 300), entries: arr(w.entries).filter(e => known(e?.ex)).map(e => ({ ex: e.ex, sets: sets(e.sets) })).filter(e => e.sets.length) }), okW = w => id(w?.id) && day(w.day) && date(w.date);
  const ws = arr(o.workouts).filter(okW).map(work).filter(w => w.entries.length), d = okW(o.draft) && !o.draft.editing ? work(o.draft) : null;
  return { plan: p, custom: cust, workouts: ws, draft: d?.entries.length ? { ...d, open: 0, upd: Date.now() } : null };
}
async function takeBackup(text) {
  const b = readBackup(text), err = m => { const e = $('#rerr'); e ? e.textContent = m : toast(m) };
  if (!b || !(b.plan || b.workouts.length)) return err('Das ist keine vollständige Sicherung. Kopiere sie noch einmal ganz.');
  if (!db || !planOk) return err('Der Speicher ist noch nicht bereit. Versuch es gleich noch einmal.');
  try {
    for (const { id, ...c } of b.custom) await db.doc('custom/' + id).set(c);
    for (const w of b.workouts) await db.doc('workouts/' + w.id).set(w);
    if (b.plan) await db.doc('plan/main').set(b.plan);
  } catch { return err('Nicht alles wurde gespeichert. Versuch es noch einmal, doppelt wird nichts angelegt.') }
  if (b.draft && !draft && !workouts().some(w => w.id === b.draft.id)) { draft = b.draft; saveDraft() }
  toTab('training'); toast(`Übernommen: dein Plan und ${b.workouts.length === 1 ? '1 Training' : b.workouts.length + ' Trainings'}.`);
}
Object.assign(A, {
  data: () => dataDlg(), restore: () => { if (plan && Object.values(plan.days || {}).some(l => l.length)) return ask('Die Sicherung ersetzt deinen jetzigen Plan. Deine Trainings bleiben und werden ergänzt.', 'restore2', 'Weiter'); restoreDlg() }, restore2: restoreDlg, browser: () => { V.browser = true; render() },
  copyAll: async () => { try { await navigator.clipboard.writeText(backup()); toast('Kopiert. Füge es jetzt in der neuen App ein.') } catch { const t = $('#bk'); t.closest('details').open = true; t.focus(); t.select(); toast('Bitte von Hand kopieren.') } },
  paste: async () => { let t; try { t = await navigator.clipboard.readText() } catch { return void ($('#rerr').textContent = 'Einfügen wurde nicht erlaubt. Nutz das Feld darunter.') } takeBackup(t) },
  saveFile: async () => {
    const name = `workout-sicherung-${iso()}.json`, f = new File([backup()], name, { type: 'application/json' });
    try { if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }); else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000) } LS.set('gym-backup', Date.now()); dlg.close(); render(); toast('Sicherung erstellt.') }
    catch (e) { if (e.name !== 'AbortError') toast('Die Sicherung wurde nicht erstellt.') }
  }
});
document.addEventListener('change', async e => { if (e.target.id === 'rf' && e.target.files[0]) takeBackup(await e.target.files[0].text()) });
// Bildschirm bleibt im laufenden Training an, wo der Browser das erlaubt
let wake = null;
async function keepAwake() { if (!LOCAL || !navigator.wakeLock) return; const on = V.live && draft && document.visibilityState === 'visible'; try { if (on && !wake) { wake = 'x'; wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null) } else if (!on && wake?.release) wake.release() } catch { wake = null } }
document.addEventListener('visibilitychange', keepAwake); setInterval(keepAwake, 3000);

/* Übernahme aus dem iPhone-Widget: #w--tag--jjjjmmtt--startbase36--übung--725x8--675x8 (kg mal 10) */
let incoming = null;
function fromWidget(h) {
  const p = h.split('--'); if (p[0] !== 'w' || !(p[1] in DAYS) || !/^20\d{6}$/.test(p[2]) || !/^[a-z0-9]{6,10}$/.test(p[3] || '')) return null;
  const w = { id: 'w' + p[3], day: p[1], date: p[2].replace(/(....)(..)(..)/, '$1-$2-$3'), start: parseInt(p[3], 36), min: null, entries: [] };
  for (const t of p.slice(4)) {
    const m = /^(\d{1,5})x(\d{1,3})$/.exec(t), last = w.entries[w.entries.length - 1];
    if (m) { if (last) last.sets.push({ kg: +m[1] / 10, reps: +m[2] }) } else if (EX.some(e => e.id === t)) w.entries.push({ ex: t, sets: [] }); else return null;
  }
  w.entries = w.entries.filter(e => e.sets.length); return w.entries.length ? w : null;
}
A.takeIn = () => { if (!incoming) return; const w = incoming; incoming = null; outbox = outbox.filter(x => x.id !== w.id).concat(w); LS.set('gym-outbox', outbox); dlg.close(); go({ tab: 'verlauf', hist: 'liste' }); flush(); toast('Training aus dem Widget übernommen.') };
function route() {
  if (location.hash.startsWith('#w--')) {
    incoming = fromWidget(location.hash.slice(1)); V.tab = ''; location.hash = 'verlauf';
    if (!incoming) return toast('Der Link aus dem Widget war unvollständig.');
    return show(`<div class="row top"><h2 style="margin:0">Training aus dem Widget</h2>${closeBtn}</div><p>${DAYS[incoming.day].name}, ${fmt(incoming.date)}: ${incoming.entries.length} ${incoming.entries.length === 1 ? 'Übung' : 'Übungen'} und ${incoming.entries.reduce((a, e) => a + e.sets.length, 0)} Sätze.</p><button class="main go" data-a="takeIn">In den Verlauf übernehmen</button>`);
  }
  const t = location.hash.slice(1); if (V.tab && t === hashOf()) return;
  if (dlg.open && !dlg.querySelector('[data-a=takeIn]')) dlg.close();
  if (t === 'live' && draft) return go({ tab: 'training', live: true, pick: null });
  if (t.startsWith('tag-') && t.slice(4) in DAYS) return go({ tab: 'training', live: false, day: t.slice(4), edit: false, pick: null });
  const keep = dlg.open; if (keep) return go({ tab: 'verlauf', live: false }); toTab(['uebungen', 'muskeln', 'verlauf'].includes(t) ? t : 'training');
}
addEventListener('hashchange', route);
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ V, draft, outbox, form: dlg.open ? [...dlg.querySelectorAll('form input,form select')].map(i => [i.id, i.value]) : null, fid: dlg.querySelector('form')?.id, fi: dlg.querySelector('form')?.dataset.i }));
function start(d) {
  if (d?.V) { Object.assign(V, d.V); if (d.draft && (!draft || d.draft.upd >= draft.upd)) draft = d.draft; (d.outbox || []).forEach(w => outbox.some(x => x.id === w.id) || outbox.push(w)) }
  const t = location.hash.slice(1); if (['uebungen', 'muskeln', 'verlauf'].includes(t)) V.tab = t; else if (t === 'live' && draft) V.live = true; else if (t.startsWith('tag-') && t.slice(4) in DAYS) V.day = t.slice(4);
  render(); if (d?.form && d.fid === 'own') { ownForm(); d.form.forEach(([i, v]) => { const e = document.getElementById(i); if (e) e.value = v }) }
  if (location.hash.startsWith('#w--')) route();
  connect();
}
hot?.ready ? hot.ready(start) : start(hot?.data);
}
