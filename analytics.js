// Progress tab: exercise progression charts (incl. Est. 1RM, Time & Distance), friends leaderboard, 1RM leaderboard, weekly muscle-group volume, PR history, session history, bodyweight & measurements.
import { fb } from './firebase-config.js';
import { getEx, MUSCLES } from './exercises-db.js';
import { leaderboardCard } from './friends.js';
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem('ff:' + k)) ?? d } catch { return d } }, lset = (k, v) => localStorage.setItem('ff:' + k, JSON.stringify(v));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isoD = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fmt = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtDur = s => s >= 60 ? `${Math.floor(s / 60)}m${s % 60 ? ' ' + (s % 60) + 's' : ''}` : `${s}s`;
let C, bw = ls('bodyweight', []), st = { ex: '', metric: '', range: '3M', mvWeek: 'this', mvTarget: ls('mvTarget', 10) }, view = { pts: [] }, charts = {}, unsub = null, curUid = null;
const METRICS = { weighted_reps: { weight: ['Top set', 'kg'], e1rm: ['Est. 1RM', 'kg'], vol: ['Volume', 'kg·reps'], reps: ['Best reps', 'reps'] }, bodyweight_reps: { reps: ['Best set', 'reps'], vol: ['Total reps', 'reps'] }, timed: { durMin: ['Time', 'min'], dist: ['Distance', 'km'], pace: ['Avg pace', 'min/km'] } };
const DAYS = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365, All: 0 };
const fset = s => s.durationSec != null ? fmtDur(s.durationSec) + (s.distanceKm > 0 ? ` · ${s.distanceKm} km` : '') : (s.weight ? s.weight + 'kg×' : '') + s.reps;

export function init(ctx) {
  C = ctx;
  const css = document.createElement('style');
  css.textContent = `.an-canvas{position:relative;height:230px}.an-canvas.sm{height:96px}.an-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line);text-align:left;width:100%}`;
  document.head.append(css);
  document.addEventListener('click', click);
  document.addEventListener('change', e => { const t = e.target;
    if (t.dataset?.an === 'ex') { st.ex = t.value; st.metric = ''; C.render() }
    if (t.id === 'bw-file') importBw(t.files[0]) });
  setInterval(watch, 1500); setInterval(() => watchMs(), 1500);
}

// ---------- charts ----------
const grad = (c, col) => { const a = c.chart.chartArea; if (!a) return col + '33'; const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom); g.addColorStop(0, col + '88'); g.addColorStop(1, col + '00'); return g };
const rise = { animation: { duration: 900, easing: 'easeOutCubic' }, animations: { y: { from: c => c.type === 'data' ? c.chart.scales.y.getPixelForValue(c.chart.scales.y.min) : undefined } } };
const base = (unit, mini) => ({ responsive: true, maintainAspectRatio: false, ...rise, plugins: { legend: { display: false } },
  scales: { x: { display: !mini, grid: { display: false }, ticks: { color: '#8b8ba0', maxTicksLimit: 6 } }, y: { display: !mini, grid: { color: 'rgba(255,255,255,.06)' }, ticks: { color: '#8b8ba0' }, title: { display: !!unit && !mini, text: unit, color: '#8b8ba0' } } } });
const line = (data, col, mini) => ({ data, borderColor: col, borderWidth: 2.5, tension: .35, pointRadius: mini ? 0 : 3, pointBackgroundColor: col, fill: true, spanGaps: true, backgroundColor: c => grad(c, col) });
function mk(id, cfg) { const el = document.getElementById(id); if (!el || !window.Chart) return; charts[id]?.destroy(); charts[id] = new Chart(el, cfg) }

// ---------- data ----------
const exList = () => { const m = new Map(); for (const h of C.S.history) for (const e of h.exercises) if (!e.skipped && e.sets?.length) m.set(e.exId, e.name); return [...m].sort((a, b) => a[1].localeCompare(b[1])) };
function series(id) {
  const out = []; for (const h of [...C.S.history].sort((a, b) => a.endedAt - b.endedAt)) {
    const e = h.exercises.find(x => x.exId === id && !x.skipped && x.sets?.length); if (!e) continue; const s = e.sets, r = s.map(x => x.reps || 0);
    const totalSec = s.reduce((a, x) => a + (x.durationSec || 0), 0);
    const totalDist = Math.round(s.reduce((a, x) => a + (x.distanceKm || 0), 0) * 100) / 100;
    const pace = totalDist > 0 && totalSec > 0 ? Math.round((totalSec / 60 / totalDist) * 100) / 100 : null;
    out.push({ date: h.date, tracking: e.tracking, weight: Math.max(...s.map(x => x.weight || 0)), reps: Math.max(...r), vol: e.tracking === 'weighted_reps' ? s.reduce((a, x) => a + (x.weight || 0) * (x.reps || 0), 0) : r.reduce((a, b) => a + b, 0),
      dur: Math.max(...s.map(x => x.durationSec || 0)), durMin: Math.round((totalSec / 60) * 100) / 100, dist: totalDist, pace,
      e1rm: Math.round(Math.max(...s.map(x => (x.weight || 0) * (1 + (x.reps || 0) / 30))) * 10) / 10, sets: s }) }
  return out;
}

// ---------- 1RM leaderboard across weighted exercises ----------
function allOneRMs() {
  const m = new Map();
  for (const h of C.S.history) {
    for (const e of h.exercises) {
      if (e.skipped || e.tracking !== 'weighted_reps' || !e.sets?.length) continue;
      for (const s of e.sets) {
        const w = +s.weight || 0, r = +s.reps || 0;
        if (w <= 0 || r <= 0) continue;
        const est = r === 1 ? w : Math.round(w * (1 + r / 30) * 10) / 10;
        const cur = m.get(e.exId);
        if (!cur || est > cur.e1rm) m.set(e.exId, { exId: e.exId, name: e.name, e1rm: est, weight: w, reps: r, date: h.date });
      }
    }
  }
  return [...m.values()].sort((a, b) => b.e1rm - a.e1rm);
}
function oneRmCard() {
  const list = allOneRMs();
  return `<section class="glass p-4 mb-4"><b>Estimated 1-rep max</b><p class="muted text-xs mt-1">Best calculated 1RM per weighted exercise (tap any lift to chart it above).</p>
  ${list.length ? list.slice(0, 10).map(x => `<button type="button" class="an-row" data-an="pickex" data-v="${esc(x.exId)}"><span><b>${esc(x.name)}</b><br><span class="muted text-xs">${x.weight} kg × ${x.reps} reps · ${fmt(x.date)}</span></span><span class="pill" style="color:var(--cyan);background:rgba(34,211,238,.12)">${x.e1rm.toFixed(1)} kg</span></button>`).join('')
  : '<p class="muted text-sm mt-2">Log a weighted exercise to calculate your estimated 1RM.</p>'}</section>`;
}

// ---------- weekly muscle-group volume ----------
const monOf = d => { const x = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); x.setUTCHours(0, 0, 0, 0); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10) };
const addDays = (iso, n) => { const x = new Date(iso + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) };
function resolveMuscle(e) {
  if (e.muscle && MUSCLES.includes(e.muscle)) return e.muscle;
  const db = getEx(e.exId);
  if (db?.muscle && MUSCLES.includes(db.muscle)) return db.muscle;
  for (const r of C.S.routines) {
    const match = r.exercises?.find(x => x.exId === e.exId || x.name === e.name);
    if (match?.muscle && MUSCLES.includes(match.muscle)) return match.muscle;
  }
  return 'Other';
}
function muscleVolumeCard() {
  const thisMon = monOf(new Date());
  const start = st.mvWeek === 'last' ? addDays(thisMon, -7) : thisMon;
  const end = addDays(start, 6);
  const counts = Object.fromEntries(MUSCLES.map(m => [m, 0]));
  for (const h of C.S.history) {
    if (h.date < start || h.date > end) continue;
    for (const e of h.exercises) {
      if (e.skipped || !e.sets?.length) continue;
      const m = resolveMuscle(e);
      if (counts[m] != null) counts[m] += e.sets.length;
    }
  }
  const tgt = Math.min(20, Math.max(6, +st.mvTarget || 10));
  const totalSets = Object.values(counts).reduce((a, b) => a + b, 0);
  return `<section class="glass p-4 mb-4"><div class="flex items-center justify-between gap-2"><b>Weekly muscle volume</b>
  <div class="flex gap-1.5"><button type="button" class="chip ${st.mvWeek === 'this' ? 'on' : ''}" data-an="mvweek" data-v="this">This week</button><button type="button" class="chip ${st.mvWeek === 'last' ? 'on' : ''}" data-an="mvweek" data-v="last">Last week</button></div></div>
  <div class="flex items-center justify-between mt-2"><span class="muted text-xs">${totalSets} working sets · target ${tgt}/muscle</span>
  <div class="flex items-center gap-1.5"><button type="button" class="chip" style="min-height:28px;padding:0 9px" data-an="mvtgt-">-</button><button type="button" class="chip" style="min-height:28px;padding:0 9px" data-an="mvtgt+">+</button></div></div>
  <div class="mt-3 space-y-2.5">${MUSCLES.map(m => {
    const s = counts[m], pct = Math.min(100, Math.round((s / tgt) * 100)), hit = s >= tgt;
    const col = hit ? 'var(--emerald)' : s > 0 ? 'var(--cyan)' : 'rgba(255,255,255,.16)';
    return `<div><div class="flex justify-between text-xs mb-1"><span><b>${m}</b></span><span style="color:${hit ? 'var(--emerald)' : 'var(--muted)'}">${s} / ${tgt} sets${hit ? ' ✓' : s === 0 ? ' · lagging' : ''}</span></div>
    <div style="height:6px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden"><div style="height:100%;width:${pct}%;background:${col};border-radius:99px;transition:width .35s ease"></div></div></div>`;
  }).join('')}</div></section>`;
}

// ---------- Progress view ----------
export function progressView() {
  requestAnimationFrame(mount);
  const exs = exList(); if (!exs.find(x => x[0] === st.ex)) st.ex = exs[0]?.[0] || '';
  let all = st.ex ? series(st.ex) : [], d = DAYS[st.range], cut = d ? isoD(new Date(Date.now() - d * 864e5)) : '', pts = all.filter(p => !cut || p.date >= cut);
  const mm = METRICS[all[0]?.tracking] || {}; if (!mm[st.metric]) st.metric = Object.keys(mm)[0] || '';
  view = { pts, metric: st.metric, unit: mm[st.metric]?.[1] };
  const isTimed = all[0]?.tracking === 'timed';
  const e1 = pts.length && pts[0].tracking === 'weighted_reps' ? pts[pts.length - 1].e1rm : 0, chg = pts.length > 1 && pts[0].e1rm ? (pts[pts.length - 1].e1rm / pts[0].e1rm - 1) * 100 : null, lastSets = all[all.length - 1]?.sets;
  const bestDist = isTimed && pts.length ? Math.max(...pts.map(p => p.dist || 0)) : 0;
  const bestTime = isTimed && pts.length ? Math.max(...pts.map(p => Math.round((p.durMin || 0) * 60))) : 0;
  const hasDist = !isTimed || st.metric !== 'dist' || pts.some(p => (p.dist || 0) > 0);
  const hasPace = !isTimed || st.metric !== 'pace' || pts.some(p => p.pace != null);
  const prs = C.S.history.flatMap(h => (h.prs || []).map(p => ({ ...p, date: h.date }))).slice(0, 15);
  return `<div class="enter"><h1 class="text-2xl font-bold mb-4">Progress</h1>
  <section class="glass p-4 mb-4">${exs.length ? `<select data-an="ex">${exs.map(([id, n]) => `<option value="${id}" ${id === st.ex ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
   <div class="row mt-3">${Object.entries(mm).map(([k, [l]]) => `<button class="chip ${k === st.metric ? 'on' : ''}" data-an="metric" data-v="${k}">${l}</button>`).join('')}</div>
   <div class="row mt-2">${Object.keys(DAYS).map(r => `<button class="chip ${r === st.range ? 'on' : ''}" data-an="range" data-v="${r}">${r}</button>`).join('')}</div>
   ${e1 ? `<div class="flex items-center gap-2 mt-3"><span class="muted text-sm">Est. 1RM</span><b class="text-xl">${e1.toFixed(1)} kg</b>${chg != null ? `<span class="pill">${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% in range</span>` : ''}</div>` : ''}
   ${isTimed && pts.length ? `<div class="flex flex-wrap items-center gap-2 mt-3"><span class="pill">Best time: ${fmtDur(bestTime)}</span>${bestDist > 0 ? `<span class="pill" style="color:var(--cyan);background:rgba(34,211,238,.12)">Best distance: ${bestDist} km</span>` : ''}</div>` : ''}
   ${pts.length && hasDist && hasPace ? `<div class="an-canvas mt-3"><canvas id="c-ex"></canvas></div>${lastSets ? `<p class="muted text-xs mt-2">Last session: ${lastSets.map(fset).join(', ')}</p>` : ''}` : `<p class="muted mt-4">${!pts.length ? 'No sessions in this range.' : 'No distance logged for this exercise in this range yet.'}</p>`}`
   : '<p class="muted">Finish a workout to see exercise progression here.</p>'}</section>
  ${leaderboardCard()}${oneRmCard()}${muscleVolumeCard()}${bwCard()}${msCard()}
  <section class="glass p-4 mb-4"><b>Personal records</b>${prs.length ? prs.map(p => `<div class="an-row"><span><span class="muted text-xs">${fmt(p.date)}</span><br>${esc(p.name)}</span><span class="pill" style="background:rgba(245,158,11,.15);color:#fbbf24">🏆 ${p.type === 'weight' ? p.value + ' kg' : p.type === 'reps' ? p.value + ' reps @ ' + p.at + ' kg' : p.type === 'distance' ? p.value + ' km' : fmtDur(p.value)}</span></div>`).join('') : '<p class="muted text-sm mt-2">No records yet. They appear when you beat a previous session.</p>'}</section>
  <section class="glass p-4"><b>Session history</b>${C.S.history.length ? C.S.history.slice(0, 20).map(h => `<button class="an-row" data-an="sess" data-id="${h.id}"><span><span class="muted text-xs">${fmt(h.date)}</span><br>${esc(h.routineName)}</span><span class="muted text-sm">${Math.round(h.actualSec / 60)} min${h.prs?.length ? ' · 🏆' + h.prs.length : ''}</span></button>`).join('') : '<p class="muted text-sm mt-2">No sessions yet.</p>'}</section></div>`;
}
function mount() {
  if (C.S.tab !== 'progress') return;
  if (view.pts.length && document.getElementById('c-ex')) {
    const col = view.metric === 'dist' ? '#22d3ee' : view.metric === 'pace' ? '#a78bfa' : '#34d399';
    mk('c-ex', { type: 'line', data: { labels: view.pts.map(p => fmt(p.date)), datasets: [line(view.pts.map(p => p[view.metric]), col)] }, options: base(view.unit) });
  }
  if (bw.length > 1) mk('c-bw', { type: 'line', data: { labels: bw.map(b => fmt(b.date)), datasets: [line(bw.map(b => b.kg), '#34d399', true)] }, options: base('', true) });
  mountMs();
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
    pickex: () => { st.ex = v; st.metric = 'e1rm'; C.render(); scrollTo({ top: 0, behavior: 'smooth' }) },
    mvweek: () => { st.mvWeek = v; C.render() },
    'mvtgt-': () => { st.mvTarget = Math.max(6, (st.mvTarget || 10) - 2); lset('mvTarget', st.mvTarget); C.render() },
    'mvtgt+': () => { st.mvTarget = Math.min(20, (st.mvTarget || 10) + 2); lset('mvTarget', st.mvTarget); C.render() },
    bwadd: () => { const kg = +document.getElementById('bw-kg').value, d = document.getElementById('bw-date').value; if (!(kg >= 20 && kg <= 400) || !d) return C.toast('Enter weight (20–400 kg) and date');
      bw.push({ date: d, kg }); saveBw([{ date: d, kg: Math.round(kg * 10) / 10 }]); C.render(); C.toast('Weight logged') },
    bwdel: () => { bw = bw.filter(x => x.date !== v); lset('bodyweight', bw); syncDrop(v); C.render() },
    bwexp: () => { const u = URL.createObjectURL(new Blob([JSON.stringify({ app: 'fitflow', type: 'bodyweight', exported: isoD(new Date()), entries: bw }, null, 1)], { type: 'application/json' })), l = document.createElement('a'); l.href = u; l.download = `fitflow-bodyweight-${isoD(new Date())}.json`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 3000) },
    bwimp: () => document.getElementById('bw-file').click(),
    msadd: () => { const d = document.getElementById('ms-date').value, e = { date: d }; for (const k in MF) { const v = +document.getElementById('ms-' + k).value; if (v) e[k] = v }
      const ok = cleanMs([e]); if (!d || !ok.length) return C.toast('Enter a date and at least one value between 5 and 300 cm'); mergeMeasurements(ok); C.render(); C.toast('Measurements logged') },
    mssel: () => { msSel = v; C.render() }, msdel: () => { ms = ms.filter(m => m.date !== v); lset('measurements', ms); msDrop(v); C.render() } })[a]?.();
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

// ---------- bodyweight cloud sync ----------
const uid = () => fb.db && fb.auth?.currentUser?.uid;
const syncPush = list => { const u = uid(); if (!u) return; const { doc, setDoc } = fb.m; list.forEach(e => setDoc(doc(fb.db, `users/${u}/bodyweight/${e.date}`), { date: e.date, kg: e.kg }).catch(console.warn)) };
const syncDrop = d => { const u = uid(); if (u) fb.m.deleteDoc(fb.m.doc(fb.db, `users/${u}/bodyweight/${d}`)).catch(console.warn) };
function watch() {
  const u = uid() || null; if (u === curUid) return; unsub?.(); unsub = null; curUid = u; if (!u) return;
  let first = true; unsub = fb.m.onSnapshot(fb.m.collection(fb.db, `users/${u}/bodyweight`), s => {
    if (s.metadata.fromCache) return; const cloud = s.docs.map(d => d.data()), before = JSON.stringify(bw);
    if (first) { first = false; const have = new Set(cloud.map(e => e.date)), extra = bw.filter(e => !have.has(e.date)); bw = clean([...cloud, ...extra]); if (extra.length) syncPush(extra) }
    else bw = clean(cloud);
    lset('bodyweight', bw); if (JSON.stringify(bw) !== before && C.S.tab === 'progress' && !document.querySelector('#player')) C.render();
  });
}

// ---------- workout summary chart ----------
export function summaryChart(entry, prevEx) {
  const v = e => e.tracking === 'timed' ? e.sets.reduce((a, s) => a + (s.durationSec || 0), 0) : e.tracking === 'weighted_reps' ? e.sets.reduce((a, s) => a + (s.weight || 0) * (s.reps || 0), 0) : e.sets.reduce((a, s) => a + (s.reps || 0), 0);
  const cur = entry.exercises.filter(e => !e.skipped && e.sets.length), pm = new Map((prevEx || []).filter(e => !e.skipped).map(e => [e.exId, e]));
  const ds = [{ label: 'This session', data: cur.map(v), backgroundColor: '#22d3ee', borderRadius: 6 }];
  if (prevEx) ds.push({ label: 'Last session', data: cur.map(e => pm.has(e.exId) ? v(pm.get(e.exId)) : 0), backgroundColor: 'rgba(139,92,246,.65)', borderRadius: 6 });
  const o = base(''); o.plugins.legend = { display: !!prevEx, labels: { color: '#c9c9d6' } }; o.scales.y.beginAtZero = true; delete o.animations;
  mk('c-sum', { type: 'bar', data: { labels: cur.map(e => e.name.length > 12 ? e.name.slice(0, 11) + '…' : e.name), datasets: ds }, options: o });
}

// ---------- used by settings.js ----------
export const getBodyweight = () => bw;
export function mergeBodyweight(list) { const ok = clean(list); if (!ok.length) return 0; bw = clean([...bw, ...ok]); lset('bodyweight', bw); syncPush(ok); return ok.length }

// ---------- body measurements (cm) ----------
const MF = { waist: 'Waist', chest: 'Chest', hips: 'Hips', arm: 'Arm', thigh: 'Thigh' };
let ms = ls('measurements', []), msSel = 'waist', unsubMs = null, curMs = null;
const cleanMs = a => [...new Map(a.filter(e => e && /^\d{4}-\d{2}-\d{2}$/.test(e.date)).map(e => { const o = { date: e.date }; for (const k in MF) { const v = +e[k]; if (v >= 5 && v <= 300) o[k] = Math.round(v * 10) / 10 } return o }).filter(o => Object.keys(o).length > 1).map(o => [o.date, o])).values()].sort((x, y) => x.date.localeCompare(y.date));
const msPush = list => { const u = uid(); if (u) list.forEach(e => fb.m.setDoc(fb.m.doc(fb.db, `users/${u}/measurements/${e.date}`), e).catch(console.warn)) };
const msDrop = d => { const u = uid(); if (u) fb.m.deleteDoc(fb.m.doc(fb.db, `users/${u}/measurements/${d}`)).catch(console.warn) };
export const getMeasurements = () => ms;
export function mergeMeasurements(list) { const ok = cleanMs(list); if (!ok.length) return 0; const m = new Map(ms.map(e => [e.date, e])); ok.forEach(e => m.set(e.date, { ...m.get(e.date), ...e })); ms = cleanMs([...m.values()]); lset('measurements', ms); msPush(ok.map(e => m.get(e.date))); return ok.length }
function watchMs() {
  const u = uid() || null; if (u === curMs) return; unsubMs?.(); unsubMs = null; curMs = u; if (!u) return; let first = true;
  unsubMs = fb.m.onSnapshot(fb.m.collection(fb.db, `users/${u}/measurements`), s => { if (s.metadata.fromCache) return; const cloud = s.docs.map(d => d.data()), before = JSON.stringify(ms);
    if (first) { first = false; const m = new Map(cloud.map(e => [e.date, e])), extra = ms.filter(e => !m.has(e.date)); ms.forEach(e => { if (m.has(e.date)) m.set(e.date, { ...e, ...m.get(e.date) }) }); ms = cleanMs([...m.values(), ...extra]); if (extra.length) msPush(extra) } else ms = cleanMs(cloud);
    lset('measurements', ms); if (JSON.stringify(ms) !== before && C.S.tab === 'progress' && !document.querySelector('#player')) C.render() });
}
function msCard() {
  const have = ms.some(m => m[msSel] != null) && bw.length, nm = MF[msSel].toLowerCase();
  return `<section class="glass p-4 mb-4"><b>Body measurements</b><p class="muted text-xs mt-1">In cm. Fill in whichever you measured.</p>
  <div class="grid grid-cols-3 gap-2 mt-3">${Object.entries(MF).map(([k, l]) => `<label class="text-[11px] muted">${l}<input type="number" step="0.1" inputmode="decimal" id="ms-${k}" style="padding:0 8px;min-height:44px"></label>`).join('')}<label class="text-[11px] muted">Date<input type="date" id="ms-date" value="${isoD(new Date())}" style="padding:0 6px;min-height:44px"></label></div>
  <button class="btn btn-primary w-full mt-3" style="min-height:46px" data-an="msadd">Log measurements</button>
  <div class="row mt-4">${Object.entries(MF).map(([k, l]) => `<button class="chip ${k === msSel ? 'on' : ''}" data-an="mssel" data-v="${k}">${l}</button>`).join('')}</div>
  ${have ? `<div class="an-canvas mt-3"><canvas id="c-ms"></canvas></div><p class="muted text-xs mt-2">Weight (kg, left axis) against ${nm} (cm, right axis).</p>` : `<p class="muted text-sm mt-3">Log your weight and at least one ${nm} measurement to compare them here.</p>`}
  ${[...ms].reverse().slice(0, 3).map(m => `<div class="an-row"><span>${fmt(m.date)}</span><span class="muted text-xs">${Object.keys(MF).filter(k => m[k] != null).map(k => MF[k] + ' ' + m[k]).join(' · ')} <button data-an="msdel" data-v="${m.date}" class="px-2">✕</button></span></div>`).join('')}</section>`;
}
function mountMs() {
  if (!document.getElementById('c-ms')) return;
  const dates = [...new Set([...bw.map(b => b.date), ...ms.filter(m => m[msSel] != null).map(m => m.date)])].sort(), bm = new Map(bw.map(b => [b.date, b.kg])), mm = new Map(ms.map(m => [m.date, m[msSel]]));
  const o = base('kg'); o.plugins.legend = { display: true, labels: { color: '#c9c9d6' } }; o.scales.y.ticks.color = '#34d399';
  o.scales.y2 = { position: 'right', grid: { drawOnChartArea: false }, ticks: { color: '#a78bfa' }, title: { display: true, text: 'cm', color: '#8b8ba0' } };
  const ds = (label, map, col, ax) => ({ label, data: dates.map(d => map.get(d) ?? null), borderColor: col, backgroundColor: col, borderWidth: 2.5, tension: .3, pointRadius: 3, spanGaps: true, yAxisID: ax });
  mk('c-ms', { type: 'line', data: { labels: dates.map(fmt), datasets: [ds('Weight', bm, '#34d399', 'y'), ds(MF[msSel], mm, '#a78bfa', 'y2')] }, options: o });
}
