import { getEx, cueFor, setCue, thumb } from './exercises-db.js';
import { pickFor } from './planner.js';
import { summaryChart } from './analytics.js';
import { getRestMode } from './settings.js';
import { notifyFriendsOfPRs } from './friends.js';
let C, W = null, tick = null, lock = null, actx = null, mute = localStorage.getItem('ff:mute') === '1';
const $ = s => document.querySelector(s), mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const fmtDur = s => s >= 60 ? `${Math.floor(s / 60)}m${s % 60 ? ' ' + (s % 60) + 's' : ''}` : `${s}s`;
const fmtTimedSet = s => fmtDur(s.durationSec || 0) + (s.distanceKm > 0 ? ` · ${s.distanceKm} km` : '');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const X = () => W.order[W.idx], persist = () => localStorage.setItem('ff:active', JSON.stringify(W));
// Timers use real timestamps (endsAt) so they stay correct while the screen is locked.
const T = total => ({ total, left: total, running: false, endsAt: 0, fired: false });
const left = t => t.running ? Math.max(0, Math.ceil((t.endsAt - Date.now()) / 1000)) : t.left;
const tgo = t => { if (left(t) <= 0) t.left = t.total; t.endsAt = Date.now() + t.left * 1000; t.running = true; t.fired = false };
const tstop = t => { t.left = left(t); t.running = false };
const trs = t => { t.left = t.total; t.running = false; t.fired = false };
function bEnd(i) { let j = i; while (W.order[j].linkNext && j + 1 < W.order.length) j++; return j }   // superset = consecutive linkNext chain
const block = () => W.order.slice(W.idx, bEnd(W.idx) + 1);
const initTimers = () => {
  W.tx = T(X().durationSec || 0);
  W.tr = T(W.order[bEnd(W.idx)].restSec || 0);
  W.checks = block().map(x => Array(Math.max(1, x.sets || 1)).fill(false));
};

export function init(ctx) {
  C = ctx; document.addEventListener('click', click); document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('visibilitychange', () => { if (W && !document.hidden) { wake(); upd() } });
  navigator.serviceWorker?.addEventListener('message', onMsg);
  try { const a = JSON.parse(localStorage.getItem('ff:active')); if (a) { W = a; if (!Array.isArray(W.checks)) W.checks = block().map(x => Array(Math.max(1, x.sets || 1)).fill(false)); open() } } catch { }
}
export function start(rid) {
  const r = C.S.routines.find(r => r.id === rid); if (!r) return; unlock();
  if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
  W = { rid, name: r.name, estSec: C.estMin(r) * 60, startedAt: Date.now(), idx: 0, phase: 'run', order: structuredClone(r.exercises), results: [] };
  initTimers(); persist(); open();
}
function open() {
  let p = $('#player'); if (!p) { p = document.createElement('div'); p.id = 'player'; document.body.append(p) }
  wake(); clearInterval(tick); tick = setInterval(upd, 250); draw(); notify();
}
function end() { sumView = 'stats'; clearInterval(tick); $('#player')?.remove(); unwake(); localStorage.removeItem('ff:active'); W = null; navigator.serviceWorker?.ready.then(r => r.getNotifications({ tag: 'workout' }).then(n => n.forEach(x => x.close()))).catch(() => { }); C.render() }

// ---------- audio / wake lock ----------
function unlock() { try { actx ??= new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume() } catch { } }
function chime() {
  navigator.vibrate?.([200, 100, 200]); if (mute || !actx) return;
  [[880, 0], [1175, .18], [1568, .36]].forEach(([f, t]) => { const o = actx.createOscillator(), g = actx.createGain(), s = actx.currentTime + t; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(.3, s + .02); g.gain.exponentialRampToValueAtTime(.001, s + .3); o.start(s); o.stop(s + .32) })
}
async function wake() { try { if (navigator.wakeLock && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => lock = null) } } catch { } }
const unwake = () => { lock?.release(); lock = null };

// ---------- data helpers ----------
const last = id => { for (const h of C.S.history) { const e = h.exercises.find(e => e.exId === id && !e.skipped && e.sets?.length); if (e) return e.sets } return null };
function target(x) { const l = last(x.exId), w = l ? Math.max(...l.map(s => s.weight || 0)) : x.weight;
  return x.tracking === 'timed' ? `${x.sets} × ${fmtDur(x.durationSec || 0)}` : `${x.sets} × ${x.reps} reps` + (x.tracking === 'weighted_reps' ? ` · ${w} kg` : '') }
const WU = { 1: [.6], 2: [.5, .75], 3: [.4, .6, .8], 4: [.4, .55, .7, .85] }, WR = { 1: [5], 2: [8, 5], 3: [8, 5, 3], 4: [8, 6, 4, 2] };
function prefill(x) {
  const l = last(x.exId), top = l ? Math.max(...l.map(s => s.weight || 0)) : x.weight, n = Math.min(x.warmup || 0, 4), tw = x.tracking === 'weighted_reps';
  const work = Array.from({ length: x.sets }, (_, i) => { const p = l?.[Math.min(i, l.length - 1)]; return x.tracking === 'timed' ? { durationSec: p?.durationSec ?? x.durationSec, distanceKm: p?.distanceKm ?? 0 } : { weight: tw ? (p?.weight ?? x.weight) : 0, reps: p?.reps ?? x.reps } });
  const warm = x.tracking === 'timed' ? [] : Array.from({ length: n }, (_, i) => ({ weight: tw ? Math.round(top * WU[n][i] / 2.5) * 2.5 : 0, reps: tw ? WR[n][i] : Math.max(2, Math.round(x.reps * WU[n][i])) }));
  return { warm, work };
}

// ---------- player screen ----------
function setChecks(x, k) {
  const arr = W.checks?.[k] || Array(Math.max(1, x.sets || 1)).fill(false);
  return `<div class="flex flex-wrap justify-center gap-2 mt-3">${arr.map((done, si) => `<button type="button" class="chip ${done ? 'on' : ''}" style="min-height:38px;padding:0 12px" data-w="chk" data-k="${k}" data-si="${si}" aria-pressed="${done}">${done ? '✓' : '○'} Set ${si + 1}</button>`).join('')}</div>`;
}
function draw() {
  if (W.phase === 'done') return summary();
  const b = block(), one = b.length === 1, lastN = W.idx + b.length === W.order.length, autoRest = getRestMode() === 'auto';
  const card = (x, k) => { const e = getEx(x.exId) || { muscle: x.muscle }, l = last(x.exId), timed = x.tracking === 'timed';
    return `<div class="glass p-5 ${one ? 'text-center' : 'mb-3'}">${one ? `<div class="flex justify-center mb-3">${thumb(e, 150)}</div>` : ''}<div class="${one ? '' : 'flex items-center gap-3 text-left'}">${one ? '' : thumb(e, 56)}<div class="flex-1 min-w-0"><h2 class="${one ? 'text-2xl' : 'text-lg'} font-bold">${esc(x.name)}</h2>
    ${x.cue ? `<p style="color:var(--cyan)">${esc(x.cue)}</p>` : ''}<p class="font-semibold mt-1">${target(x)}</p>${x.warmup && !timed ? `<p class="muted text-xs">+ ${x.warmup} warm-up set${x.warmup > 1 ? 's' : ''}</p>` : ''}
    ${l ? `<p class="muted text-xs mt-1">Last: ${l.map(s => s.durationSec != null ? fmtTimedSet(s) : (s.weight ? s.weight + '×' : '') + s.reps).join(', ')}</p>` : ''}</div>${one ? '' : `<button class="chip" data-w="swap" data-i="${W.idx + k}">Swap</button>`}</div>
    ${setChecks(x, k)}
    ${one && timed ? `<div class="my-4"><div id="tx" class="text-6xl font-bold tabular-nums">${mmss(left(W.tx))}</div><div class="flex gap-2 mt-3"><button class="btn btn-primary flex-1" data-w="txgo">${W.tx.running ? 'Pause' : 'Start'}</button><button class="btn btn-ghost" data-w="txreset">Reset</button></div></div>` : ''}</div>` };
  $('#player').innerHTML = `<div class="pl-in"><div class="flex items-center justify-between mb-3"><button data-w="quit" class="px-3 py-2 text-lg">✕</button>
  <div class="text-center"><b>Exercise ${W.idx + 1}${one ? '' : '–' + (W.idx + b.length)} of ${W.order.length}</b><p class="muted text-xs">${esc(W.name)} · <span id="el">0:00</span></p></div><button data-w="mute" class="px-3 py-2 text-lg">${mute ? '🔇' : '🔔'}</button></div>
  ${one ? '' : '<p class="muted text-xs text-center mb-2">Superset: alternate exercises each set, rest after the last one.</p>'}${b.map(card).join('')}
  <div class="text-center mt-3"><button class="pill press" data-w="rest" style="min-height:44px;font-size:15px;padding:0 18px">⏱ Rest <span id="tr">${mmss(left(W.tr))}</span>${W.tr.running ? ' · tap to reset' : autoRest ? ' · auto' : ''}</button></div>
  <div class="flex gap-2 mt-4">${one ? `<button class="btn btn-ghost flex-1" data-w="swap" data-i="${W.idx}">Swap</button>` : ''}<button class="btn btn-ghost flex-1" data-w="skip">Skip</button><button class="btn btn-primary flex-[2]" data-w="next">${lastN ? 'Finish' : 'Next'}</button></div></div>`;
}
function upd() {
  if (!W || W.phase !== 'run') return; const el = $('#el'); if (el) el.textContent = mmss(Math.floor((Date.now() - W.startedAt) / 1000));
  for (const k of ['tx', 'tr']) { const t = W[k], v = left(t), n = $('#' + k); if (n) n.textContent = mmss(v);
    if (t.running && v <= 0 && !t.fired) { t.fired = true; t.running = false; t.left = 0; chime(); persist(); draw() } }
}
function toggleCheck(k, si) {
  const b = block();
  if (!Array.isArray(W.checks) || W.checks.length !== b.length) W.checks = b.map(x => Array(Math.max(1, x.sets || 1)).fill(false));
  const row = W.checks[k];
  if (!row || si < 0 || si >= row.length) return;
  row[si] = !row[si];
  const isLastInBlock = k === b.length - 1;
  if (row[si] && getRestMode() === 'auto' && isLastInBlock && W.tr.total > 0) {
    trs(W.tr);
    tgo(W.tr);
  }
  persist();
  draw();
}
function click(e) {
  const b = e.target.closest('[data-w]'); if (!b || !W) return; unlock();
  ({ mute: () => { mute = !mute; localStorage.setItem('ff:mute', mute ? '1' : '0'); draw() },
    quit: () => { if (confirm('End this workout? Progress so far will be discarded.')) end() },
    chk: () => toggleCheck(+b.dataset.k, +b.dataset.si),
    txgo: () => { W.tx.running ? tstop(W.tx) : tgo(W.tx); persist(); draw() }, txreset: () => { trs(W.tx); persist(); draw() },
    rest: () => { W.tr.running ? trs(W.tr) : tgo(W.tr); persist(); draw() },
    sumtab: () => { sumView = b.dataset.v; summary() }, skip, next: logModal, swap: () => swap(b.dataset.i !== undefined ? +b.dataset.i : W.idx), done: end,
    addset: () => { const c = document.querySelector(`[data-ex="${b.dataset.k}"]`), s = readSets(c), x = block()[+b.dataset.k]; s.work.push({ ...s.work[s.work.length - 1] }); c.querySelector('.lsets').innerHTML = s.warm.map(rowH(x.tracking, 1)).join('') + s.work.map(rowH(x.tracking)).join('') },
    nochange: () => commit(block().map(prefill), block().map(x => cueFor(x.exId))),
    savelog: () => { const cs = [...document.querySelectorAll('[data-ex]')]; commit(cs.map(c => readSets(c)), cs.map(c => c.querySelector('.lnote').value)) } })[b.dataset.w]?.();
}
function swap(i) {
  pickFor(W.order[i].muscle, n => { const o = W.order[i]; W.order[i] = { ...o, exId: n.id, name: n.name, muscle: n.muscle, tracking: n.tracking, weight: 0, durationSec: n.tracking === 'timed' ? (o.durationSec || 45) : 0, cue: cueFor(n.id), linkNext: n.tracking === 'timed' ? false : o.linkNext };
    initTimers(); persist(); draw(); notify() })
}
function skip() { block().forEach((x, k) => { W.results[W.idx + k] = { exId: x.exId, name: x.name, muscle: x.muscle, tracking: x.tracking, skipped: true, sets: [], note: '' } }); advance() }

// ---------- per-set progress popup ----------
const rowH = (t, wu) => (s, i) => {
  if (t === 'timed') {
    const dMin = Math.floor((s.durationSec || 0) / 60), dSec = (s.durationSec || 0) % 60;
    return `<div class="flex items-center gap-1.5 mb-2" data-s><span class="muted text-xs shrink-0" style="width:44px">Set ${i + 1}</span>
    <input type="number" inputmode="numeric" min="0" data-k="durMin" value="${dMin}" style="padding:0 6px;min-height:42px"><span class="muted text-xs">m</span>
    <input type="number" inputmode="numeric" min="0" max="59" data-k="durSec" value="${dSec}" style="padding:0 6px;min-height:42px"><span class="muted text-xs">s</span>
    <input type="number" inputmode="decimal" min="0" step="any" data-k="distanceKm" placeholder="0" value="${s.distanceKm || ''}" style="padding:0 6px;min-height:42px"><span class="muted text-xs">km</span></div>`;
  }
  return `<div class="flex items-center gap-2 mb-2" data-s${wu ? ' data-wu="1"' : ''}><span class="muted text-sm" style="width:70px">${wu ? 'Warm-up' : 'Set'} ${i + 1}</span>
  ${t === 'weighted_reps' ? `<input type="number" inputmode="decimal" step="any" data-k="weight" value="${s.weight}"><span class="muted">kg</span>` : ''}<input type="number" inputmode="numeric" data-k="reps" value="${s.reps}"><span class="muted">reps</span></div>`;
};
const readSets = (root = document) => {
  const g = sel => [...root.querySelectorAll(sel)].map(r => {
    const raw = Object.fromEntries([...r.querySelectorAll('input')].map(i => [i.dataset.k, +i.value || 0]));
    if ('durMin' in raw || 'durSec' in raw) {
      return { durationSec: Math.max(0, Math.floor(raw.durMin || 0)) * 60 + Math.max(0, Math.floor(raw.durSec || 0)), distanceKm: Math.max(0, Math.round((raw.distanceKm || 0) * 100) / 100) };
    }
    return raw;
  });
  return { warm: g('[data-s][data-wu]'), work: g('[data-s]:not([data-wu])') };
};
function logModal() {
  const b = block(); C.modal(`<h3 class="text-lg font-bold">Did you make progress?</h3>${b.length > 1 ? '<p class="muted text-sm">Superset</p>' : ''}
  ${b.map((x, k) => { const p = prefill(x); return `<div data-ex="${k}" class="mt-3"><p class="font-semibold mb-1">${esc(x.name)} <span class="muted text-xs">· ${last(x.exId) ? 'from last time' : 'your target'}${x.tracking === 'timed' ? ' (km optional)' : ''}</span></p><div class="lsets">${p.warm.map(rowH(x.tracking, 1)).join('')}${p.work.map(rowH(x.tracking)).join('')}</div>
  <button class="chip mb-2" data-w="addset" data-k="${k}">+ Set</button><input class="lnote" maxlength="80" placeholder="1-line note / cue" value="${esc(cueFor(x.exId))}"></div>` }).join('')}
  <div class="flex gap-2 mt-4"><button class="btn btn-ghost flex-1" data-w="nochange">No change</button><button class="btn btn-primary flex-1" data-w="savelog">Save & next</button></div>`);
}
function commit(res, notes) {
  block().forEach((x, k) => { W.results[W.idx + k] = { exId: x.exId, name: x.name, muscle: x.muscle, tracking: x.tracking, skipped: false, sets: res[k].work, warmups: res[k].warm, note: notes[k].trim() };
    if (notes[k].trim() !== cueFor(x.exId)) { setCue(x.exId, notes[k].trim()); C.save('cues') } });
  C.closeModal(); advance();
}
function advance() { W.idx = bEnd(W.idx) + 1; if (W.idx >= W.order.length) return finish(); initTimers(); persist(); draw(); notify() }

// ---------- finish, PR detection, summary ----------
const tot = h => { let vol = 0, reps = 0, dur = 0, dist = 0; for (const e of h.exercises) for (const s of e.sets) { vol += (s.weight || 0) * (s.reps || 0); reps += s.reps || 0; dur += s.durationSec || 0; dist += s.distanceKm || 0 } return { vol, reps, dur, dist: Math.round(dist * 100) / 100 } };
function findPRs(res) {
  const out = []; for (const r of res) { if (r.skipped || !r.sets.length) continue;
    const past = C.S.history.flatMap(h => h.exercises.filter(e => e.exId === r.exId && !e.skipped).flatMap(e => e.sets)); if (!past.length) continue;
    if (r.tracking === 'timed') {
      const m = Math.max(...r.sets.map(s => s.durationSec || 0));
      if (m > Math.max(...past.map(s => s.durationSec || 0))) out.push({ exId: r.exId, name: r.name, type: 'duration', value: m });
      const md = Math.max(...r.sets.map(s => s.distanceKm || 0)), pd = Math.max(0, ...past.map(s => s.distanceKm || 0));
      if (md > 0 && md > pd) out.push({ exId: r.exId, name: r.name, type: 'distance', value: md });
    }
    else { const mw = Math.max(...r.sets.map(s => s.weight || 0)), pw = Math.max(...past.map(s => s.weight || 0));
      if (mw > pw) out.push({ exId: r.exId, name: r.name, type: 'weight', value: mw });
      else { const mr = Math.max(...r.sets.filter(s => (s.weight || 0) === mw).map(s => s.reps)), pr = Math.max(0, ...past.filter(s => (s.weight || 0) === mw).map(s => s.reps)); if (pr && mr > pr) out.push({ exId: r.exId, name: r.name, type: 'reps', value: mr, at: mw }) } } }
  return out;
}
function finish() {
  const now = Date.now(), res = W.results.filter(Boolean), prev = C.S.history.find(h => h.routineId === W.rid);
  const entry = { id: 'h' + now.toString(36), date: iso(new Date()), routineId: W.rid, routineName: W.name, startedAt: W.startedAt, endedAt: now, actualSec: Math.round((now - W.startedAt) / 1000), estSec: W.estSec, exercises: res, prs: findPRs(res) };
  W.prevTot = prev ? tot(prev) : null; W.prevEx = prev ? prev.exercises : null; W.entry = entry; W.phase = 'done'; C.S.history.unshift(entry); C.save('history', [entry]);
  if (entry.prs?.length) notifyFriendsOfPRs(entry.prs);
  unwake(); persist(); draw(); notify();
}
let sumView = 'stats';
function summary() {
  const e = W.entry, t = tot(e), p = W.prevTot, min = s => Math.round(s / 60);
  const row = (l, v, pv, u, dec = 0) => v || pv ? `<div class="flex justify-between py-2 border-t" style="border-color:var(--line)"><span class="muted">${l}</span><span><b>${dec ? v.toFixed(dec) : Math.round(v)}${u}</b>${pv != null ? ` <span class="text-xs ${v >= pv ? '' : 'muted'}" style="${v >= pv ? 'color:var(--emerald)' : ''}">${v >= pv ? '▲' : '▼'} ${dec ? Math.abs(v - pv).toFixed(dec) : Math.abs(Math.round(v - pv))}</span>` : ''}</span></div>` : '';
  const stats = `<div class="glass p-5 mt-4"><div class="flex justify-between"><span class="muted">Duration</span><span><b>${min(e.actualSec)} min</b> <span class="muted text-xs">est. ${min(e.estSec)}</span></span></div>
  ${row('Volume (kg)', t.vol, p?.vol, ' kg')}${row('Total reps', t.reps, p?.reps, '')}${row('Timed work', t.dur, p?.dur, 's')}${row('Distance', t.dist, p?.dist, ' km', 2)}<p class="muted text-xs mt-3">${p ? 'Arrows compare with your last session of this routine.' : 'First session of this routine, so there is nothing to compare yet.'}</p></div>`;
  const chart = `<div class="glass p-4 mt-4"><div class="an-canvas"><canvas id="c-sum"></canvas></div><p class="muted text-xs mt-2">Volume per exercise: kg × reps for weighted lifts, reps for bodyweight, seconds for holds.${W.prevEx ? '' : ' No previous session to compare yet.'}</p></div>`;
  $('#player').innerHTML = `<div class="pl-in enter"><h1 class="text-2xl font-bold mt-4">Workout complete</h1><p class="muted">${esc(e.routineName)}</p>
  <div class="flex gap-2 mt-4"><button class="chip ${sumView === 'stats' ? 'on' : ''}" data-w="sumtab" data-v="stats">Stats</button><button class="chip ${sumView === 'chart' ? 'on' : ''}" data-w="sumtab" data-v="chart">Chart</button></div>
  ${sumView === 'chart' ? chart : stats}
  ${e.prs.length ? `<div class="glass p-5 mt-4"><b>Personal records</b><div class="flex flex-wrap gap-2 mt-3">${e.prs.map(r => `<span class="pr">🏆 New PR · ${esc(r.name)} ${r.type === 'weight' ? r.value + ' kg' : r.type === 'reps' ? r.value + ' reps @ ' + r.at + ' kg' : r.type === 'distance' ? r.value + ' km' : fmtDur(r.value)}</span>`).join('')}</div></div>` : ''}
  <button class="btn btn-primary w-full mt-5" data-w="done">Done</button></div>`;
  if (sumView === 'chart') requestAnimationFrame(() => summaryChart(e, W.prevEx));
}

// ---------- notification with quick actions ----------
async function notify() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try { const reg = await navigator.serviceWorker.ready;
    if (W.phase === 'done') return reg.showNotification('Workout Complete — Show Results', { body: `${W.name} · tap to see your summary`, tag: 'workout', renotify: true, icon: 'icons/icon.svg' });
    const x = X(); reg.showNotification(`${W.name} · ${W.idx + 1}/${W.order.length}`, { body: `${block().map(y => y.name).join(' + ')} — ${target(x)}${x.restSec ? ' · rest ' + x.restSec + 's' : ''}`, tag: 'workout', silent: true, requireInteraction: true, icon: 'icons/icon.svg',
      actions: [{ action: 'next', title: 'Next' }, { action: 'skip', title: 'Skip' }] });
  } catch { }
}
function onMsg(e) {
  if (e.data?.type !== 'notif-action' || !W) return; const a = e.data.action;
  if (W.phase === 'done') return a === 'open' && summary();
  if (a === 'skip') skip(); else if (a === 'next') commit(block().map(prefill), block().map(y => cueFor(y.exId)));
}
