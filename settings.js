// Step 5: weekly streak + goal, full backup/restore, customizable reminder (+ optional ntfy.sh), rest mode.
// Syncs users/{uid}/profile/main (ff:profile) and users/{uid}/settings/main (ff:settings).
import { fb } from './firebase-config.js';
import * as ex from './exercises-db.js';
import { getBodyweight, mergeBodyweight, getMeasurements, mergeMeasurements } from './analytics.js';
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], SUN = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem('ff:' + k)) ?? d } catch { return d } }, lset = (k, v) => localStorage.setItem('ff:' + k, JSON.stringify(v));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const validTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : '07:00';
let C, prof = { targetPerWeek: 3, units: 'kg', createdAt: Date.now(), ...ls('profile', {}) }, set = { notify7am: false, reminderTime: '07:00', ntfyTopic: '', restMode: 'auto', ...ls('settings', {}) }, unsubs = [], curUid = null;
const kv = (m, k, v) => new Promise((res, rej) => { const o = indexedDB.open('ff', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onerror = () => rej(o.error);
  o.onsuccess = () => { const s = o.result.transaction('kv', m).objectStore('kv'), r = m === 'readonly' ? s.get(k) : s.put(v, k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) } });

export const getRestMode = () => set.restMode === 'manual' ? 'manual' : 'auto';

export function init(ctx) {
  C = ctx; document.addEventListener('click', click);
  document.addEventListener('change', e => { const t = e.target;
    if (t.id === 'ntfy-topic') { const v = t.value.trim(); if (v && !/^[A-Za-z0-9_-]{1,64}$/.test(v)) { C.toast('Topic: letters, numbers, - and _ only'); t.value = set.ntfyTopic; return } set.ntfyTopic = v; saveSet(); ntfySchedule() }
    if (t.id === 'bk-file') importAll(t.files[0]) });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() });
  setInterval(watch, 1500); setInterval(check, 60000); setTimeout(check, 3000); if (set.notify7am) regPeriodic();
}

// ---------- weekly streak ----------
const mon = s => { const x = new Date(s + 'T00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x) };
const back = s => { const x = new Date(s + 'T00:00'); x.setDate(x.getDate() - 7); return iso(x) };
function counts() { const c = {}; for (const h of C.S.history) { const w = mon(h.date); c[w] = (c[w] || 0) + 1 } return c }
export function streak() { const c = counts(), t = prof.targetPerWeek; let w = mon(iso(new Date())), n = 0; if ((c[w] || 0) >= t) n++; w = back(w); while ((c[w] || 0) >= t) { n++; w = back(w) } return n }
const thisWeek = () => counts()[mon(iso(new Date()))] || 0;

// ---------- Profile UI ----------
export function profileSection() {
  const on = set.notify7am, perm = window.Notification ? Notification.permission : 'unsupported', rt = validTime(set.reminderTime), rm = getRestMode();
  return `<section class="glass p-5 mt-4"><b>Weekly goal</b><div class="flex items-center justify-between mt-3"><span class="muted">Workouts per week</span>
  <div class="flex items-center gap-3"><button class="chip" data-st="tgt-">−</button><b class="text-xl" style="min-width:20px;text-align:center">${prof.targetPerWeek}</b><button class="chip" data-st="tgt+">+</button></div></div>
  <p class="muted text-sm mt-3">🔥 ${streak()}-week streak · this week ${thisWeek()}/${prof.targetPerWeek}</p></section>
  <section class="glass p-5 mt-4"><div class="flex items-center justify-between gap-2"><b>Rest timer mode</b>
  <div class="flex gap-1.5"><button type="button" class="chip ${rm === 'auto' ? 'on' : ''}" data-st="rmauto">Auto</button><button type="button" class="chip ${rm === 'manual' ? 'on' : ''}" data-st="rmmanual">Manual</button></div></div>
  <p class="muted text-xs mt-2">${rm === 'auto' ? 'Checking off a set automatically starts the rest timer.' : 'Checking off a set tracks your progress; tap the rest pill whenever you want to time rest.'}</p></section>
  <section class="glass p-5 mt-4"><div class="flex items-center justify-between gap-2"><div class="flex items-center gap-1.5"><b>Morning reminder (${esc(rt)})</b><button type="button" class="p-1.5 rounded-lg muted" style="line-height:0" data-st="edittime" aria-label="Edit reminder time"><i data-lucide="pencil" width="14" height="14"></i></button></div><button class="chip ${on ? 'on' : ''}" data-st="tog">${on ? 'On' : 'Off'}</button></div>
  <p class="muted text-xs mt-2">Shows today's routine and duration when a workout is scheduled. ${perm === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Works when the app is installed; Android may also deliver it while closed.'}</p>
  <input id="ntfy-topic" class="mt-3" placeholder="Optional ntfy.sh topic (reliable background delivery)" value="${esc(set.ntfyTopic)}" maxlength="64" autocapitalize="off">
  <p class="muted text-xs mt-2">Install the free ntfy app, subscribe to your topic and pick a hard-to-guess name (topics are public). While this is set, the app schedules your next 3 days on ntfy.sh whenever you open it.</p>
  <div class="flex gap-2 mt-3"><button class="btn btn-ghost flex-1" style="min-height:44px" data-st="testn">Test notification</button><button class="btn btn-ghost flex-1" style="min-height:44px" data-st="testntfy">Test ntfy</button></div></section>
  <section class="glass p-5 mt-4"><b>Backup</b><p class="muted text-xs mt-1">Routines, schedule, history, custom exercises, cues, bodyweight, goal and reminder settings in one file.</p>
  <div class="flex gap-2 mt-3"><button class="btn btn-ghost flex-1" style="min-height:44px" data-st="bexp">Export all data</button><button class="btn btn-ghost flex-1" style="min-height:44px" data-st="bimp">Import backup</button></div><input type="file" id="bk-file" accept="application/json,.json" hidden></section>`;
}
function click(e) {
  const b = e.target.closest('[data-st]'); if (!b) return;
  ({ 'tgt-': () => setTarget(prof.targetPerWeek - 1), 'tgt+': () => setTarget(prof.targetPerWeek + 1), tog: toggle,
    rmauto: () => { set.restMode = 'auto'; saveSet(); C.render(); C.toast('Rest timer: Auto') },
    rmmanual: () => { set.restMode = 'manual'; saveSet(); C.render(); C.toast('Rest timer: Manual') },
    edittime: editTimeModal, savetime: saveTime, mclose: () => C.closeModal(),
    testn: () => show('FitFlow test', `Reminders are working. See you at ${validTime(set.reminderTime)}.`), testntfy: testNtfy,
    bexp: exportAll, bimp: () => document.getElementById('bk-file').click() })[b.dataset.st]?.();
}
function editTimeModal() {
  const cur = validTime(set.reminderTime);
  C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">Reminder time</h3><button type="button" class="btn btn-ghost" style="min-height:40px" data-st="mclose">Cancel</button></div>
  <p class="muted text-sm mb-3">Choose when FitFlow should send your daily workout reminder on scheduled training days.</p>
  <input id="rem-time" type="time" value="${esc(cur)}" class="mb-4" style="min-height:48px;font-size:16px;color-scheme:dark">
  <button type="button" class="btn btn-primary w-full" data-st="savetime">Save time</button>`);
}
function saveTime() {
  const v = document.getElementById('rem-time')?.value?.trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return C.toast('Pick a valid time');
  if (set.reminderTime !== v) {
    set.reminderTime = v;
    lset('ntfySent', {});
    saveSet();
    if (set.notify7am) { check(); ntfySchedule(); }
  }
  C.closeModal();
  C.render();
  C.toast(`Reminder set for ${v}`);
}
function setTarget(n) { prof.targetPerWeek = Math.min(7, Math.max(1, n)); saveProf(); C.render() }
async function toggle() {
  if (!set.notify7am && window.Notification && Notification.permission === 'default') await Notification.requestPermission();
  if (!set.notify7am && (!window.Notification || Notification.permission !== 'granted')) { C.toast('Allow notifications to enable reminders'); return }
  set.notify7am = !set.notify7am; saveSet(); if (set.notify7am) { regPeriodic(); ntfySchedule() } check(); C.render();
}

// ---------- scheduled reminder ----------
const routineFor = d => { const id = C.S.schedule[SUN[d.getDay()]]; return C.S.routines.find(r => r.id === id) };
async function show(title, body, tag = 'morning') { try { if (window.Notification && Notification.permission === 'default') await Notification.requestPermission();
  const reg = await navigator.serviceWorker.ready; await reg.showNotification(title, { body, tag, icon: 'icons/icon.svg', vibrate: [150, 80, 150] }) } catch { C.toast('Could not show a notification here') } }
async function writeReminder() {
  const days = {}; for (const [i, k] of SUN.entries()) { const r = C.S.routines.find(r => r.id === C.S.schedule[k]); if (r) days[k] = { name: r.name, min: C.estMin(r), n: r.exercises.length } }
  const v = JSON.stringify({ enabled: set.notify7am, time: validTime(set.reminderTime), days }); if (v !== ls('reminderSnap', '')) { lset('reminderSnap', v); try { await kv('readwrite', 'reminder', JSON.parse(v)) } catch { } } }
async function check() {
  try { await writeReminder(); if (!set.notify7am || !window.Notification || Notification.permission !== 'granted') return; ntfySchedule();
    const n = new Date(), today = iso(n);
    const [hh, mm] = validTime(set.reminderTime).split(':').map(Number);
    const target = hh * 60 + mm, nowMin = n.getHours() * 60 + n.getMinutes();
    const diff = (nowMin - target + 1440) % 1440;
    if (diff >= 240) return;
    if (await kv('readonly', 'lastReminder') === today) return;
    const r = routineFor(n); if (!r || C.S.history.some(x => x.date === today)) return; await kv('readwrite', 'lastReminder', today);
    show(`Today: ${r.name}`, `~${C.estMin(r)} min · ${r.exercises.length} exercises. Let's go!`) } catch { } }
const regPeriodic = () => navigator.serviceWorker?.ready.then(r => r.periodicSync?.register('morning-reminder', { minInterval: 6 * 36e5 })).catch(() => { });
async function ntfySchedule() {
  const t = set.ntfyTopic.trim(); if (!t || !set.notify7am || !navigator.onLine) return; const sent = ls('ntfySent', {}), now = new Date();
  const [hh, mm] = validTime(set.reminderTime).split(':').map(Number);
  for (let i = 0; i < 3; i++) { const d = new Date(now); d.setDate(d.getDate() + i); d.setHours(hh, mm, 0, 0); const k = iso(d); if (d <= now || sent[k]) continue; const r = routineFor(d); if (!r) continue;
    try { const res = await fetch('https://ntfy.sh/' + encodeURIComponent(t), { method: 'POST', body: `${r.name} · ~${C.estMin(r)} min · ${r.exercises.length} exercises`, headers: { Title: 'Time to train', Tags: 'muscle', At: String(Math.floor(d / 1000)) } }); if (res.ok) sent[k] = 1 } catch { } }
  for (const k of Object.keys(sent)) if (k < iso(new Date(now - 864e5))) delete sent[k]; lset('ntfySent', sent);
}
async function testNtfy() {
  const t = set.ntfyTopic.trim(); if (!t) return C.toast('Enter a topic first');
  try { const r = await fetch('https://ntfy.sh/' + encodeURIComponent(t), { method: 'POST', body: 'ntfy is connected to FitFlow.', headers: { Title: 'FitFlow test', Tags: 'muscle' } }); C.toast(r.ok ? 'Sent. Check your ntfy app.' : 'ntfy.sh rejected the request') } catch { C.toast('Could not reach ntfy.sh (offline?)') }
}

// ---------- profile + settings persistence and Firestore sync ----------
const saveProf = () => { lset('profile', prof); push('profile', prof) }, saveSet = () => { lset('settings', set); push('settings', set); writeReminder() };
const uid = () => fb.db && fb.auth?.currentUser?.uid;
const push = (name, data) => { const u = uid(); if (u) fb.m.setDoc(fb.m.doc(fb.db, `users/${u}/${name}/main`), JSON.parse(JSON.stringify(data))).catch(console.warn) };
function watch() {
  const u = uid() || null; if (u === curUid) return; unsubs.forEach(f => f()); unsubs = []; curUid = u; if (!u) return;
  const doc = (name, obj, store) => unsubs.push(fb.m.onSnapshot(fb.m.doc(fb.db, `users/${u}/${name}/main`), s => {
    if (s.metadata.fromCache) return; if (!s.exists()) return push(name, obj());
    const before = JSON.stringify(obj()); Object.assign(obj(), s.data()); lset(store, obj()); if (JSON.stringify(obj()) !== before) { writeReminder(); if (!document.querySelector('#player')) C.render() } }));
  doc('profile', () => prof, 'profile'); doc('settings', () => set, 'settings');
}

// ---------- full backup ----------
function exportAll() {
  const data = { profile: prof, settings: { ...set, muteChime: localStorage.getItem('ff:mute') === '1' }, routines: C.S.routines, schedule: C.S.schedule, history: C.S.history, customExercises: ex.state.custom, cues: ex.state.cues, bodyweight: getBodyweight(), measurements: getMeasurements() };
  const u = URL.createObjectURL(new Blob([JSON.stringify({ app: 'fitflow', type: 'backup', version: 1, exported: iso(new Date()), data }, null, 1)], { type: 'application/json' })), a = document.createElement('a');
  a.href = u; a.download = `fitflow-backup-${iso(new Date())}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 3000); C.toast('Backup exported');
}
async function importAll(f) {
  if (!f) return; let j; try { j = JSON.parse(await f.text()); if (j.app !== 'fitflow' || j.type !== 'backup' || !j.data) throw 0 } catch { return C.toast('That is not a FitFlow backup file') }
  const d = j.data, n = {};
  if (Array.isArray(d.routines)) { const m = new Map(C.S.routines.map(r => [r.id, r])); n.routines = 0; for (const r of d.routines) { if (!r?.id || !Array.isArray(r.exercises)) continue; const o = m.get(r.id); if (!o || (r.updatedAt || 0) >= (o.updatedAt || 0)) { m.set(r.id, r); n.routines++ } } C.S.routines = [...m.values()]; C.save('routines') }
  if (d.schedule && typeof d.schedule === 'object') { for (const k of DAYS) if (d.schedule[k]) C.S.schedule[k] = d.schedule[k]; C.save('schedule') }
  if (Array.isArray(d.history)) { const have = new Set(C.S.history.map(h => h.id)), add = d.history.filter(h => h?.id && Array.isArray(h.exercises) && !have.has(h.id)); n.sessions = add.length; if (add.length) { C.S.history = [...C.S.history, ...add].sort((a, b) => b.endedAt - a.endedAt); C.save('history', add) } }
  if (Array.isArray(d.customExercises)) { const m = new Map(ex.state.custom.map(e => [e.id, e])); d.customExercises.forEach(e => e?.id && e.name && m.set(e.id, e)); ex.state.custom = [...m.values()]; ex.reloadCustom(); C.save('custom') }
  if (d.cues && typeof d.cues === 'object') { Object.assign(ex.state.cues, d.cues); C.save('cues') }
  n.weights = mergeBodyweight(Array.isArray(d.bodyweight) ? d.bodyweight : []); mergeMeasurements(Array.isArray(d.measurements) ? d.measurements : []);
  if (d.profile) { prof = { ...prof, ...d.profile, targetPerWeek: Math.min(7, Math.max(1, +d.profile.targetPerWeek || prof.targetPerWeek)) }; saveProf() }
  if (d.settings) { const { muteChime, ...s } = d.settings; set = { ...set, ...s }; if (muteChime !== undefined) localStorage.setItem('ff:mute', muteChime ? '1' : '0'); saveSet() }
  C.render(); C.toast(`Imported: ${n.routines ?? 0} routines, ${n.sessions ?? 0} sessions, ${n.weights} weights`);
}
