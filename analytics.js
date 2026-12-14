// Progress tab: exercise progression charts, PR history, session history, bodyweight tracker, workout-summary chart.
import { fb } from './firebase-config.js';
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem('ff:' + k)) ?? d } catch { return d } }, lset = (k, v) => localStorage.setItem('ff:' + k, JSON.stringify(v));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isoD = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fmt = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
let C, bw = ls('bodyweight', []), st = { ex: '', metric: '', range: '3M' }, view = { pts: [] }, charts = {}, unsub = null, curUid = null;
const METRICS = { weighted_reps: { weight: ['Top set', 'kg'], vol: ['Volume', 'kg·reps'], reps: ['Best reps', 'reps'] }, bodyweight_reps: { reps: ['Best set', 'reps'], vol: ['Total reps', 'reps'] }, timed: { dur: ['Longest hold', 's'] } };
const DAYS = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365, All: 0 };
const fset = s => s.durationSec != null ? s.durationSec + 's' : (s.weight ? s.weight + 'kg×' : '') + s.reps;

export function init(ctx) {
  C = ctx;
  const css = document.createElement('style');
  css.textContent = `.an-canvas{position:relative;height:230px}.an-canvas.sm{height:96px}.an-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line);text-align:left;width:100%}`;
  document.head.append(css);
  document.addEventListener('click', click);
  document.addEventListener('change', e => { const t = e.target;
    if (t.dataset?.an === 'ex') { st.ex = t.value; st.metric = ''; C.render() }
    if (t.id === 'bw-file') importBw(t.files[0]) });
  setInterval(watch, 1500);   // follows the real Firebase auth user, independent of app.js
}

// ---------- charts ----------
const grad = (c, col) => { const a = c.chart.chartArea; if (!a) return col + '33'; const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, col + '88'); g.addColorStop(1, col + '00'); return g };
// One-time animation: points rise from the baseline, then the chart settles (resizes don't animate).
const rise = { animation: { duration: 900, easing: 'easeOutCubic' }, animations: { y: { from: c => c.type === 'data' ? c.chart.scales.y.getPixelForValue(c.chart.scales.y.min) : undefined } } };
const base = (unit, mini) => ({ responsive: true, maintainAspectRatio: false, ...rise, plugins: { legend: { display: false } },
  scales: { x: { display: !mini, grid: { display: false }, ticks: { color: '#8b8ba0', maxTicksLimit: 6 } }, y: { display: !mini, grid: { color: 'rgba(255,255,255,.06)' }, ticks: { color: '#8b8ba0' }, title: { display: !!unit && !mini, text: unit, color: '#8b8ba0' } } } });
const line = (data, col, mini) => ({ data, borderColor: col, borderWidth: 2.5, tension: .35, pointRadius: mini ? 0 : 3, pointBackgroundColor: col, fill: true, backgroundColor: c => grad(c, col) });
function mk(id, cfg) { const el = document.getElementById(id); if (!el || !window.Chart) return; charts[id]?.destroy(); charts[id] = new Chart(el, cfg) }

// ---------- data ----------
const exList = () => { const m = new Map(); for (const h of C.S.history) for (const e of h.exercises) if (!e.skipped && e.sets?.length) m.set(e.exId, e.name); return [...m].sort((a, b) => a[1].localeCompare(b[1])) };
function series(id) {
  const out = []; for (const h of [...C.S.history].sort((a, b) => a.endedAt - b.endedAt)) {
    const e = h.exercises.find(x => x.exId === id && !x.skipped && x.sets?.length); if (!e) continue; const s = e.sets, r = s.map(x => x.reps || 0);
    out.push({ date: h.date, tracking: e.tracking, weight: Math.max(...s.map(x => x.weight || 0)), reps: Math.max(...r), vol: e.tracking === 'weighted_reps' ? s.reduce((a, x) => a + (x.weight || 0) * (x.reps || 0), 0) : r.reduce((a, b) => a + b, 0),
      dur: Math.max(...s.map(x => x.durationSec || 0)), e1rm: Math.max(...s.map(x => (x.weight || 0) * (1 + (x.reps || 0) / 30))), sets: s }) }
  return out;
}

// ---------- Progress view ----------
export function progressView() {
  requestAnimationFrame(mount);
  const exs = exList(); if (!exs.find(x => x[0] === st.ex)) st.ex = exs[0]?.[0] || '';
  let all = st.ex ? series(st.ex) : [], d = DAYS[st.range], cut = d ? isoD(new Date(Date.now() - d * 864e5)) : '', pts = all.filter(p => !cut || p.date >= cut);
  const mm = METRICS[all[0]?.tracking] || {}; if (!mm[st.metric]) st.metric = Object.keys(mm)[0] || '';
  view = { pts, metric: st.metric, unit: mm[st.metric]?.[1] };
  const e1 = pts.length && pts[0].tracking === 'weighted_reps' ? pts[pts.length - 1].e1rm : 0, chg = pts.length > 1 && pts[0].e1rm ? (pts[pts.length - 1].e1rm / pts[0].e1rm - 1) * 100 : null, lastSets = all[all.length - 1]?.sets;
  const prs = C.S.history.flatMap(h => (h.prs || []).map(p => ({ ...p, date: h.date }))).slice(0, 15);
  return `<div class="enter"><h1 class="text-2xl font-bold mb-4">Progress</h1>
  <section class="glass p-4 mb-4">${exs.length ? `<select data-an="ex">${exs.map(([id, n]) => `<option value="${id}" ${id === st.ex ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
   <div class="row mt-3">${Object.entries(mm).map(([k, [l]]) => `<button class="chip ${k === st.metric ? 'on' : ''}" data-an="metric" data-v="${k}">${l}</button>`).join('')}</div>
   <div class="row mt-2">${Object.keys(DAYS).map(r => `<button class="chip ${r === st.range ? 'on' : ''}" data-an="range" data-v="${r}">${r}</button>`).join('')}</div>
   ${e1 ? `<div class="flex items-center gap-2 mt-3"><span class="muted text-sm">Est. 1RM</span><b class="text-xl">${e1.toFixed(1)} kg</b>${chg != null ? `<span class="pill">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% in range</span>` : ''}</div>` : ''}
   ${pts.length ? `<div class="an-canvas mt-3"><canvas id="c-ex"></canvas></div>${lastSets ? `<p class="muted text-xs mt-2">Last session: ${lastSets.map(fset).join(', ')}</p>` : ''}` : '<p class="muted mt-4">No sessions in this range.</p>'}`
   : '<p class="muted">Finish a workout to see exercise progression here.</p>'}</section>
  ${bwCard()}
  <section class="glass p-4 mb-4"><b>Personal records</b>${prs.length ? prs.map(p => `<div class="an-row"><span><span class="muted text-xs">${fmt(p.date)}</span><br>${esc(p.name)}</span><span class="pill" style="background:rgba(245,158,11,.15);color:#fbbf24">🏆 ${p.type === 'weight' ? p.value + ' kg' : p.type === 'reps' ? p.value + ' reps @ ' + p.at + ' kg' : p.value + 's'}</span></div>`).join('') : '<p class="muted text-sm mt-2">No records yet. They appear when you beat a previous session.</p>'}</section>
  <section class="glass p-4"><b>Session history</b>${C.S.history.length ? C.S.history.slice(0, 20).map(h => `<button class="an-row" data-an="sess" data-id="${h.id}"><span><span class="muted text-xs">${fmt(h.date)}</span><br>${esc(h.routineName)}</span><span class="muted text-sm">${Math.round(h.actualSec / 60)} min${h.prs?.length ? ' · 🏆' + h.prs.length : ''}</span></button>`).join('') : '<p class="muted text-sm mt-2">No sessions yet.</p>'}</section></div>`;
}
function mount() {
  if (C.S.tab !== 'progress') return;
  if (view.pts.length) mk('c-ex', { type: 'line', data: { labels: view.pts.map(p => fmt(p.date)), datasets: [line(view.pts.map(p => p[view.metric]), '#34d399')] }, options: base(view.unit) });
  if (bw.length > 1) mk('c-bw', { type: 'line', data: { labels: bw.map(b => fmt(b.date)), datasets: [line(bw.map(b => b.kg), '#34d399', true)] }, options: base('', true) });
}

// ---------- bodyweight ----------
function bwCard() {
  const l = bw[bw.length - 1], ref = l && ([...bw].reverse().find(b => b.date <= isoD(new Date(new Date(l.date + 'T00:00').getTime() - 7 * 864e5))) || (bw.length > 1 ? bw[bw.length - 2] : null)), wk = l && ref && ref.date <= isoD(new Date(new Date(l.date + 'T00:00').getTime() - 7 * 864e5)), dl = ref ? l.kg - ref.kg : null;
  return `<section class="glass p-4 mb-4" style="border-color:rgba(52,211,153,.35)"><b>Bodyweight</b>
  <div class="flex items-end justify-between mt-2"><div><span class="text-4xl font-bold">${l ? l.kg.toFixed(1) : '—'}</span><span class="muted"> kg</span>${dl != null ? `<p class="text-sm" style="color:${dl <= 0 ? 'var(--emerald)' : '#fbbf24'}">${dl > 0 ? '+' : ''}${dl.toFixed(1)} kg vs ${wk ? 'last week' : 'previous entry'}</p>` : '<p class="muted text-sm">Log your first weight below</p>'}</div>
  ${bw.length > 1 ? '<div class="an-canvas sm" style="width:52%"><canvas id="c-bw"></canvas></div>' : ''}</div>
  <div class="flex gap-2 mt-4"><input id="bw-kg" type="number" step="0.1" min="20" max="400" inputmode="decimal" placeholder="kg" style="max-width:96px"><input id="bw-date" type="date" value="${isoD(new Date())}"><button class="btn btn-primary" style="min-height:48px" data-an="bwadd">Log</button></div>
  ${[...bw].reverse().slice(0, 5).map(b => `<div class="an-row"><span>${fmt(b.date)}</span><span><b>${b.kg.toFixed(1)} kg</b> <button data-an="bwdel" data-v="${b.date}" class="px-2 muted">✕</button></span></div>`).join('')}
  <div class="flex gap-2 mt-3"><button class="btn btn-ghost flex-1" style="min-height:44px" data-an="bwexp">Export JSON</button><button class="btn btn-ghost flex-1" style="min-height:44px" data-an="bwimp">Import JSON</button></div><input type="file" id="bw-file" accept="application/json,.json" hidden></section>`;
}
const clean = a => [...new Map(a.filter(e => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && +e.kg >= 20 && +e.kg <= 400).map(e => [e.date, { date: e.date, kg: Math.round(+e.kg * 10) / 10 }])).values()].sort((a, b) => a.date.localeCompare(b.date));
const saveBw = push => { bw = clean(bw); lset('bodyweight', bw); syncPush(push || bw) };
function click(e) {
  const b = e.target.closest('[data-an]'); if (!b) return; const a = b.dataset.an, v = b.dataset.v;
  ({ metric: () => { st.metric = v; C.render() }, range: () => { st.range = v; C.render() }, sess: () => sessModal(b.dataset.id), close: () => C.closeModal(),
    bwadd: () => { const kg = +document.getElementById('bw-kg').value, d = document.getElementById('bw-date').value; if (!(kg >= 20 && kg <= 400) || !d) return C.toast('Enter weight (20–400 kg) and date');
      bw.push({ date: d, kg }); saveBw([{ date: d, kg: Math.round(kg * 10) / 10 }]); C.render(); C.toast('Weight logged') },
    bwdel: () => { bw = bw.filter(x => x.date !== v); lset('bodyweight', bw); syncDrop(v); C.render() },
    bwexp: () => { const u = URL.createObjectURL(new Blob([JSON.stringify({ app: 'fitflow', type: 'bodyweight', exported: isoD(new Date()), entries: bw }, null, 1)], { type: 'application/json' })), l = document.createElement('a'); l.href = u; l.download = `fitflow-bodyweight-${isoD(new Date())}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 3000) },
    bwimp: () => document.getElementById('bw-file').click() })[a]?.();
}
async function importBw(f) {
  if (!f) return; try { const j = JSON.parse(await f.text()), arr = Array.isArray(j) ? j : j.entries, ok = clean(arr || []); if (!ok.length) throw 0;
    bw = [...bw, ...ok]; saveBw(ok); C.render(); C.toast(`Imported ${ok.length} entries`) } catch { C.toast('That file is not a valid bodyweight backup') }
}
function sessModal(id) {
  const h = C.S.history.find(x => x.id === id); if (!h) return;
  C.modal(`<h3 class="text-lg font-bold">${esc(h.routineName)}</h3><p class="muted text-sm mb-3">${fmt(h.date)} · ${Math.round(h.actualSec / 60)} min (est. ${Math.round(h.estSec / 60)})</p>
  ${h.exercises.map(e => `<div class="an-row"><span>${esc(e.name)}</span><span class="muted text-sm">${e.skipped ? 'skipped' : e.sets.map(fset).join(', ')}</span></div>`).join('')}<button class="btn btn-ghost w-full mt-4" data-an="close">Close</button>`);
}

// ---------- bodyweight cloud sync: users/{uid}/bodyweight/{date} {date, kg} ----------
const uid = () => fb.db && fb.auth?.currentUser?.uid;
const syncPush = list => { const u = uid(); if (!u) return; const { doc, setDoc } = fb.m; list.forEach(e => setDoc(doc(fb.db, `users/${u}/bodyweight/${e.date}`), { date: e.date, kg: e.kg }).catch(console.warn)) };
const syncDrop = d => { const u = uid(); if (u) fb.m.deleteDoc(fb.m.doc(fb.db, `users/${u}/bodyweight/${d}`)).catch(console.warn) };
function watch() {
  const u = uid() || null; if (u === curUid) return; unsub?.(); unsub = null; curUid = u; if (!u) return;
  let first = true; unsub = fb.m.onSnapshot(fb.m.collection(fb.db, `users/${u}/bodyweight`), s => {
    if (s.metadata.fromCache) return; const cloud = s.docs.map(d => d.data()), before = JSON.stringify(bw);
    if (first) { first = false; const have = new Set(cloud.map(e => e.date)), extra = bw.filter(e => !have.has(e.date)); bw = clean([...cloud, ...extra]); if (extra.length) syncPush(extra) }   // merge local + cloud on first sync
    else bw = clean(cloud);
    lset('bodyweight', bw); if (JSON.stringify(bw) !== before && C.S.tab === 'progress' && !document.querySelector('#player')) C.render();
  });
}

// ---------- workout summary chart (used by workout-player.js) ----------
export function summaryChart(entry, prevEx) {
  const v = e => e.tracking === 'timed' ? e.sets.reduce((a, s) => a + (s.durationSec || 0), 0) : e.tracking === 'weighted_reps' ? e.sets.reduce((a, s) => a + (s.weight || 0) * (s.reps || 0), 0) : e.sets.reduce((a, s) => a + (s.reps || 0), 0);
  const cur = entry.exercises.filter(e => !e.skipped && e.sets.length), pm = new Map((prevEx || []).filter(e => !e.skipped).map(e => [e.exId, e]));
  const ds = [{ label: 'This session', data: cur.map(v), backgroundColor: '#22d3ee', borderRadius: 6 }];
  if (prevEx) ds.push({ label: 'Last session', data: cur.map(e => pm.has(e.exId) ? v(pm.get(e.exId)) : 0), backgroundColor: 'rgba(139,92,246,.65)', borderRadius: 6 });
  const o = base(''); o.plugins.legend = { display: !!prevEx, labels: { color: '#c9c9d6' } }; o.scales.y.beginAtZero = true; delete o.animations;
  mk('c-sum', { type: 'bar', data: { labels: cur.map(e => e.name.length > 12 ? e.name.slice(0, 11) + '…' : e.name), datasets: ds }, options: o });
}

// ---------- used by settings.js (full backup) ----------
export const getBodyweight = () => bw;
export function mergeBodyweight(list) { const ok = clean(list); if (!ok.length) return 0; bw = clean([...bw, ...ok]); lset('bodyweight', bw); syncPush(ok); return ok.length }
