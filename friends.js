// Mutual two-way friends, randomized usernames & shareable friend codes, shared-exercises-only leaderboard, collapsible top-left menu with blue notification dot, and full-screen friend profile view.
import { fb } from './firebase-config.js';
import { getEx } from './exercises-db.js';
const ls = (k, d) => { try { return JSON.parse(localStorage.getItem('ff:' + k)) ?? d } catch { return d } }, lset = (k, v) => localStorage.setItem('ff:' + k, JSON.stringify(v));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtDur = s => s >= 60 ? `${Math.floor(s / 60)}m${s % 60 ? ' ' + (s % 60) + 's' : ''}` : `${s}s`;
const pairId = (a, b) => [a, b].sort().join('_');

const genCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'FF-';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

const ADJ = ['Iron', 'Apex', 'Neon', 'Swift', 'Titan', 'Nova', 'Steel', 'Pulse', 'Volt', 'Prime', 'Shadow', 'Blaze', 'Frost', 'Hyper', 'Alpha', 'Rogue'];
const NOUN = ['Wolf', 'Hawk', 'Viper', 'Bear', 'Falcon', 'Tiger', 'Rex', 'Fox', 'Lion', 'Cobra', 'Lynx', 'Rhino', 'Shark', 'Phoenix', 'Knight', 'Ghost'];
const genUsername = () => {
  const a = ADJ[Math.floor(Math.random() * ADJ.length)];
  const n = NOUN[Math.floor(Math.random() * NOUN.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${a}${n}${num}`;
};

let C, curUid = null, unsubs = [], friendUnsubs = new Map();
let me = ls('pubProfile', null);
let friendships = [], friendProfiles = new Map(), notifs = ls('notifs', []);
let pendingCode = null, lbEx = '', menuOpen = false;

export function init(ctx) {
  C = ctx;
  ensureDropdownMenu();
  document.addEventListener('click', click);
  setInterval(watch, 1200);
}

// ---------- URL ?addfriend=FF-XXXXXX support ----------
export function readFriendParam() {
  const params = new URLSearchParams(location.search);
  const raw = params.get('addfriend');
  if (!raw) return;
  history.replaceState(null, '', location.pathname + location.hash);
  pendingCode = raw.trim().toUpperCase();
}
export function checkPendingFriend() {
  if (!pendingCode || !C?.S?.user) return;
  const code = pendingCode;
  pendingCode = null;
  sendFriendRequest(code);
}

// ---------- compute local weekly streak & bests per exercise ----------
function computeStreak() {
  const hist = C?.S?.history || [];
  if (!hist.length) return 0;
  const monOf = d => {
    const x = new Date(d.getTime() - d.getTimezoneOffset() * 6e4);
    x.setUTCHours(0, 0, 0, 0);
    x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
    return x.toISOString().slice(0, 10);
  };
  const weeks = new Set(hist.map(h => monOf(new Date(h.date + 'T00:00'))));
  const cur = new Date();
  let check = monOf(cur);
  if (!weeks.has(check)) {
    const prev = new Date(cur);
    prev.setDate(prev.getDate() - 7);
    check = monOf(prev);
    if (!weeks.has(check)) return 0;
  }
  let count = 0;
  const cursor = new Date(check + 'T00:00:00Z');
  while (weeks.has(cursor.toISOString().slice(0, 10))) {
    count++;
    cursor.setUTCDate(cursor.getUTCDate() - 7);
  }
  return count;
}

function computeMyStats() {
  const stats = {};
  for (const h of C.S.history) {
    for (const e of h.exercises) {
      if (e.skipped || !e.sets?.length) continue;
      const cur = stats[e.exId] || { name: e.name, tracking: e.tracking, e1rm: 0, weight: 0, reps: 0, dur: 0, dist: 0, date: h.date };
      for (const s of e.sets) {
        if (e.tracking === 'weighted_reps') {
          const w = +s.weight || 0, r = +s.reps || 0;
          if (w > 0 && r > 0) {
            const est = r === 1 ? w : Math.round(w * (1 + r / 30) * 10) / 10;
            if (est > cur.e1rm) { cur.e1rm = est; cur.weight = w; cur.reps = r; cur.date = h.date; }
          }
        } else if (e.tracking === 'bodyweight_reps') {
          const r = +s.reps || 0;
          if (r > cur.reps) { cur.reps = r; cur.date = h.date; }
        } else if (e.tracking === 'timed') {
          const d = +s.durationSec || 0, km = +s.distanceKm || 0;
          if (d > cur.dur) { cur.dur = d; cur.date = h.date; }
          if (km > cur.dist) { cur.dist = Math.round(km * 100) / 100; cur.date = h.date; }
        }
      }
      stats[e.exId] = cur;
    }
  }
  return stats;
}

export async function syncPublicStats() {
  const u = C?.S?.user;
  if (!u || !fb.db) return;
  const { doc, getDoc, setDoc } = fb.m;
  const ref = doc(fb.db, `publicProfiles/${u.uid}`);
  let existing = (me && me.uid === u.uid) ? me : null;
  if (!existing) {
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) existing = snap.data();
    } catch { }
  }
  let code = existing?.friendCode;
  if (!code) {
    for (let i = 0; i < 6; i++) {
      const candidate = genCode();
      try {
        await setDoc(doc(fb.db, `friendCodes/${candidate}`), { uid: u.uid, createdAt: Date.now() });
        code = candidate;
        break;
      } catch { }
    }
  }
  const randomName = (existing?.username || genUsername()).slice(0, 24);
  const ntfyTopic = ls('settings', {}).ntfyTopic || '';
  const payload = {
    uid: u.uid,
    username: randomName,
    friendCode: code || genCode(),
    ntfyTopic,
    streak: computeStreak(),
    stats: computeMyStats(),
    updatedAt: Date.now()
  };
  me = payload;
  lset('pubProfile', me);
  try { await setDoc(ref, payload, { merge: true }); } catch (e) { console.warn('Public profile sync:', e); }
}

// ---------- live Firestore listeners ----------
function watch() {
  const u = fb.db && fb.auth?.currentUser?.uid || null;
  if (u === curUid) return;
  unsubs.forEach(f => f()); unsubs = [];
  friendUnsubs.forEach(f => f()); friendUnsubs.clear();
  friendships = []; friendProfiles.clear();
  if (me && me.uid !== u) { me = null; localStorage.removeItem('ff:pubProfile'); }
  curUid = u;
  updateBadges();
  if (!u) return;

  const { collection, doc, query, where, onSnapshot } = fb.m;
  syncPublicStats().then(() => checkPendingFriend());

  // Watch own public profile
  unsubs.push(onSnapshot(doc(fb.db, `publicProfiles/${u}`), s => {
    if (s.exists()) { me = s.data(); lset('pubProfile', me); if (C.S.tab === 'profile' && !document.querySelector('#player')) C.render(); }
  }));

  // Watch friendships involving me
  const qF = query(collection(fb.db, 'friendships'), where('users', 'array-contains', u));
  unsubs.push(onSnapshot(qF, s => {
    friendships = s.docs.map(d => ({ id: d.id, ...d.data() }));
    const activeIds = new Set(friendships.map(f => f.users.find(x => x !== u)).filter(Boolean));
    for (const [fid, unsub] of friendUnsubs) {
      if (!activeIds.has(fid)) { unsub(); friendUnsubs.delete(fid); friendProfiles.delete(fid); }
    }
    for (const fid of activeIds) {
      if (!friendUnsubs.has(fid)) {
        friendUnsubs.set(fid, onSnapshot(doc(fb.db, `publicProfiles/${fid}`), ps => {
          if (ps.exists()) friendProfiles.set(fid, ps.data());
          updateBadges();
          if ((C.S.tab === 'progress' || C.S.tab === 'profile') && !document.querySelector('#player')) C.render();
        }));
      }
    }
    updateBadges();
    if ((C.S.tab === 'progress' || C.S.tab === 'profile') && !document.querySelector('#player')) C.render();
  }));

  // Watch notifications inbox
  let firstNotif = true;
  unsubs.push(onSnapshot(collection(fb.db, `notifications/${u}/items`), s => {
    const prevIds = new Set(notifs.map(n => n.id));
    notifs = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    lset('notifs', notifs);
    updateBadges();
    if (!firstNotif) {
      for (const n of notifs) {
        if (!prevIds.has(n.id) && !n.read) fireOsNotification(n.title, n.body, n.id);
      }
    }
    firstNotif = false;
  }));
}

async function fireOsNotification(title, body, tag = 'fitflow-social') {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg) await reg.showNotification(title, { body, tag, icon: 'icons/icon.svg', vibrate: [150, 80, 150] });
  } catch { }
}

async function notifyUser(targetUid, title, body, type = 'info', extra = {}) {
  const u = C?.S?.user;
  if (!u || !fb.db || !targetUid) return;
  const { doc, setDoc } = fb.m;
  const id = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  try {
    await setDoc(doc(fb.db, `notifications/${targetUid}/items/${id}`), {
      fromUid: u.uid,
      fromName: me?.username || 'A friend',
      type,
      title,
      body,
      read: false,
      createdAt: Date.now(),
      ...extra
    });
  } catch (e) { console.warn('Notify write failed:', e); }

  const fp = friendProfiles.get(targetUid);
  if (fp?.ntfyTopic && navigator.onLine) {
    fetch('https://ntfy.sh/' + encodeURIComponent(fp.ntfyTopic), {
      method: 'POST',
      body,
      headers: { Title: title, Tags: 'muscle' }
    }).catch(() => { });
  }
}

export async function pushLocalNotification(title, body, type = 'pr') {
  const u = C?.S?.user;
  const item = { id: 'local_' + Date.now().toString(36), type, title, body, read: false, createdAt: Date.now() };
  if (!u || !fb.db) {
    notifs.unshift(item);
    notifs = notifs.slice(0, 40);
    lset('notifs', notifs);
    updateBadges();
    return;
  }
  await notifyUser(u.uid, title, body, type);
}

export async function notifyFriendsOfPRs(prs) {
  const u = C?.S?.user;
  if (!u || !prs?.length) return;
  const who = me?.username || 'Your friend';
  const accepted = friendships.filter(f => f.status === 'accepted').map(f => f.users.find(x => x !== u));
  for (const p of prs) {
    const val = p.type === 'weight' ? `${p.value} kg` : p.type === 'reps' ? `${p.value} reps @ ${p.at} kg` : p.type === 'distance' ? `${p.value} km` : fmtDur(p.value);
    await pushLocalNotification(`🏆 New PR: ${p.name}`, `You hit ${val}!`, 'pr');
    for (const fid of accepted) {
      await notifyUser(fid, `🏆 ${who} hit a new PR!`, `${p.name}: ${val}`, 'friend_pr');
    }
  }
}

// ---------- friend actions ----------
async function sendFriendRequest(rawCode) {
  const u = C?.S?.user;
  if (!u || !fb.db) return C.toast('Sign in to add friends');
  const code = rawCode.trim().toUpperCase();
  if (!code) return C.toast('Enter a friend code');
  if (code === me?.friendCode) return C.toast("That's your own friend code!");

  const { doc, getDoc, setDoc } = fb.m;
  try {
    const snap = await getDoc(doc(fb.db, `friendCodes/${code}`));
    if (!snap.exists()) return C.toast('Friend code not found');
    const targetUid = snap.data().uid;
    if (targetUid === u.uid) return C.toast("That's your own friend code!");

    const pid = pairId(u.uid, targetUid);
    const fRef = doc(fb.db, `friendships/${pid}`);
    const existing = await getDoc(fRef);
    if (existing.exists()) {
      const d = existing.data();
      if (d.status === 'accepted') return C.toast('You are already friends!');
      if (d.fromUid === u.uid) return C.toast('Friend request already sent');
      await acceptRequest(pid);
      return;
    }

    const myName = me?.username || 'Someone';
    await setDoc(fRef, {
      users: [u.uid, targetUid].sort(),
      fromUid: u.uid,
      status: 'pending',
      createdAt: Date.now()
    });
    await notifyUser(targetUid, 'New friend request', `${myName} (${me?.friendCode || ''}) wants to compare workouts with you.`, 'friend_req', { pairId: pid });
    C.toast('Friend request sent!');
    if (document.getElementById('friends-sheet')) openFriendsModal();
  } catch (e) {
    console.error(e);
    C.toast('Could not send request — check connection');
  }
}

async function acceptRequest(pid) {
  const u = C?.S?.user;
  if (!u || !fb.db) return;
  const { doc, updateDoc } = fb.m;
  const f = friendships.find(x => x.id === pid);
  const otherUid = f?.users?.find(x => x !== u.uid);
  try {
    await updateDoc(doc(fb.db, `friendships/${pid}`), { status: 'accepted', acceptedAt: Date.now() });
    if (otherUid) {
      const myName = me?.username || 'Your friend';
      await notifyUser(otherUid, 'Friend request accepted', `${myName} accepted your friend request! You can now compare shared exercises.`, 'friend_acc');
    }
    C.toast('Friend added!');
    if (document.getElementById('notif-sheet')) openNotifModal();
    else if (document.getElementById('friends-sheet')) openFriendsModal();
  } catch (e) { console.warn(e); C.toast('Could not accept request'); }
}

async function declineOrRemoveFriend(pid, fromProfileView = false) {
  if (!fb.db) return;
  const { doc, deleteDoc } = fb.m;
  try {
    await deleteDoc(doc(fb.db, `friendships/${pid}`));
    C.toast('Friend removed');
    if (document.getElementById('notif-sheet')) openNotifModal();
    else if (fromProfileView || document.getElementById('friends-sheet')) openFriendsModal();
  } catch (e) { console.warn(e); }
}

// ---------- Profile UI card ----------
export function profileFriendCard() {
  const u = C?.S?.user;
  if (!u) {
    return `<section class="glass p-5 mt-4"><b>Friends &amp; Leaderboard</b><p class="muted text-xs mt-1">Sign in to get your randomized username, shareable friend code, and compare shared exercises with friends.</p></section>`;
  }
  const code = me?.friendCode || 'Generating…';
  const uname = me?.username || 'Generating…';
  const accepted = friendships.filter(f => f.status === 'accepted');
  const incoming = friendships.filter(f => f.status === 'pending' && f.fromUid !== u.uid);
  const outgoing = friendships.filter(f => f.status === 'pending' && f.fromUid === u.uid);

  return `<section class="glass p-5 mt-4">
    <div class="flex items-center justify-between gap-2">
      <div><p class="muted text-xs">Username</p><div class="flex items-center gap-1.5"><b>${esc(uname)}</b>
      <button type="button" class="p-1.5 rounded-lg muted" style="line-height:0" data-fr="editname" aria-label="Edit username"><i data-lucide="pencil" width="14" height="14"></i></button></div></div>
      <div class="text-right"><p class="muted text-xs">Friend code</p><b style="color:var(--cyan);letter-spacing:.05em">${esc(code)}</b></div>
    </div>
    <div class="flex gap-2 mt-3">
      <button type="button" class="btn btn-ghost flex-1" style="min-height:42px" data-fr="copycode"><i data-lucide="copy" width="16"></i>Copy code</button>
      <button type="button" class="btn btn-ghost flex-1" style="min-height:42px" data-fr="sharecode"><i data-lucide="share-2" width="16"></i>Share link</button>
    </div>
    <div class="flex gap-2 mt-4">
      <input id="fr-code-in" placeholder="Enter friend code (e.g. FF-8K4P9W)" maxlength="12" autocapitalize="characters" style="text-transform:uppercase">
      <button type="button" class="btn btn-primary shrink-0" style="min-height:48px" data-fr="add">Add</button>
    </div>
    ${incoming.length ? `<div class="mt-4 pt-3 border-t" style="border-color:var(--line)"><p class="text-xs font-semibold mb-2" style="color:var(--cyan)">Incoming requests (${incoming.length})</p>
      ${incoming.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        return `<div class="flex items-center justify-between gap-2 py-1.5"><span><b>${esc(fp?.username || 'Athlete')}</b> <span class="muted text-xs">${esc(fp?.friendCode || '')}</span></span>
        <div class="flex gap-1.5"><button type="button" class="btn btn-primary" style="min-height:34px;padding:0 12px;font-size:13px" data-fr="accept" data-pid="${esc(f.id)}">Accept</button><button type="button" class="btn btn-ghost" style="min-height:34px;padding:0 10px;font-size:13px" data-fr="decline" data-pid="${esc(f.id)}">✕</button></div></div>`;
      }).join('')}</div>` : ''}
    ${accepted.length ? `<div class="mt-4 pt-3 border-t" style="border-color:var(--line)"><p class="muted text-xs mb-2">Friends (${accepted.length})</p>
      ${accepted.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        return `<div class="flex items-center justify-between py-1.5"><button type="button" class="text-left" data-fr="viewfriend" data-fid="${esc(fid)}" data-pid="${esc(f.id)}"><b>${esc(fp?.username || 'Friend')}</b> <span class="muted text-xs">${esc(fp?.friendCode || '')}</span></button>
        <button type="button" class="muted text-xs px-2 py-1" data-fr="remove" data-pid="${esc(f.id)}">Remove</button></div>`;
      }).join('')}</div>` : ''}
    ${outgoing.length ? `<p class="muted text-xs mt-3">Pending sent: ${outgoing.map(f => esc(friendProfiles.get(f.users.find(x => x !== u.uid))?.username || 'Sent')).join(', ')}</p>` : ''}
  </section>`;
}

// ---------- Shared-exercises-only Leaderboard (Progress tab) ----------
export function leaderboardCard() {
  const u = C?.S?.user;
  if (!u) return '';
  const acceptedIds = friendships.filter(f => f.status === 'accepted').map(f => f.users.find(x => x !== u.uid)).filter(Boolean);
  if (!acceptedIds.length) {
    return `<section class="glass p-4 mb-4"><b>Friends leaderboard</b><p class="muted text-xs mt-1">Add friends using their Friend Code to compare lifts on exercises you both do.</p></section>`;
  }

  const myStats = computeMyStats();
  const myExIds = Object.keys(myStats);
  const sharedMap = new Map();
  for (const exId of myExIds) {
    const matchingFriends = acceptedIds.filter(fid => friendProfiles.get(fid)?.stats?.[exId]);
    if (matchingFriends.length) {
      sharedMap.set(exId, { name: myStats[exId].name || getEx(exId)?.name || exId, tracking: myStats[exId].tracking, friends: matchingFriends });
    }
  }

  const sharedList = [...sharedMap.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (!sharedList.length) {
    return `<section class="glass p-4 mb-4"><b>Friends leaderboard</b><p class="muted text-xs mt-1">No overlapping exercises yet. Once you and a friend both log the same exercise, it appears here.</p></section>`;
  }

  if (!sharedMap.has(lbEx)) lbEx = sharedList[0][0];
  const chosen = sharedMap.get(lbEx);
  const trk = chosen.tracking;

  const scoreOf = st => {
    if (!st) return 0;
    if (trk === 'weighted_reps') return st.e1rm || 0;
    if (trk === 'bodyweight_reps') return st.reps || 0;
    return st.dist > 0 ? st.dist : (st.dur || 0);
  };
  const labelOf = st => {
    if (trk === 'weighted_reps') return `${(st.e1rm || 0).toFixed(1)} kg 1RM (${st.weight}×${st.reps})`;
    if (trk === 'bodyweight_reps') return `${st.reps || 0} reps`;
    return st.dist > 0 ? `${st.dist} km · ${fmtDur(st.dur || 0)}` : fmtDur(st.dur || 0);
  };

  const rows = [
    { uid: u.uid, name: (me?.username || 'You') + ' (You)', isMe: true, st: myStats[lbEx] },
    ...chosen.friends.map(fid => {
      const fp = friendProfiles.get(fid);
      return { uid: fid, name: fp?.username || 'Friend', isMe: false, st: fp?.stats?.[lbEx] };
    })
  ].sort((a, b) => scoreOf(b.st) - scoreOf(a.st));

  const medals = ['🥇', '🥈', '🥉'];
  return `<section class="glass p-4 mb-4" style="border-color:rgba(139,92,246,.35)">
    <div class="flex items-center justify-between gap-2 mb-2"><b>Friends leaderboard</b><span class="pill" style="color:var(--violet);background:rgba(139,92,246,.14)">Shared exercises only</span></div>
    <select data-fr="lbex" class="mb-3">${sharedList.map(([id, info]) => `<option value="${esc(id)}" ${id === lbEx ? 'selected' : ''}>${esc(info.name)} (${info.friends.length + 1} athletes)</option>`).join('')}</select>
    ${rows.map((r, idx) => `<div class="an-row" style="${r.isMe ? 'background:rgba(34,211,238,.06);border-radius:12px;padding-left:8px;padding-right:8px' : ''}">
      <span class="flex items-center gap-2 min-w-0"><span style="width:24px">${medals[idx] || '#' + (idx + 1)}</span><b class="truncate">${esc(r.name)}</b></span>
      <span class="pill shrink-0" style="${idx === 0 ? 'color:var(--emerald);background:rgba(52,211,153,.14)' : ''}">${esc(labelOf(r.st))}</span>
    </div>`).join('')}
  </section>`;
}

// ---------- Collapsible Top-Left Dropdown Menu (Notifications + Friends) ----------
function ensureDropdownMenu() {
  if (document.getElementById('ff-menu-wrap')) return;
  const wrap = document.createElement('div');
  wrap.id = 'ff-menu-wrap';
  wrap.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:14px;z-index:45';

  const btnCss = 'width:40px;height:40px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:rgba(20,20,30,.82);backdrop-filter:blur(14px);border:1px solid var(--line);color:#fff;position:relative';
  const blueDotCss = 'display:none;position:absolute;top:1px;right:1px;width:10px;height:10px;border-radius:999px;background:#38bdf8;box-shadow:0 0 0 2px rgba(15,15,24,.95)';

  wrap.innerHTML = `
    <button id="ff-menu-toggle" type="button" aria-label="Social & Notifications" aria-expanded="false" style="${btnCss}">
      <i data-lucide="chevron-down" width="18" height="18"></i>
      <span id="ff-menu-dot" style="${blueDotCss}"></span>
    </button>
    <div id="ff-menu-drop" style="display:none;margin-top:8px;padding:6px;border-radius:18px;background:rgba(18,18,28,.94);backdrop-filter:blur(16px);border:1px solid var(--line);box-shadow:0 12px 32px rgba(0,0,0,.45);min-width:172px">
      <button id="ff-bell" type="button" style="width:100%;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;color:#fff;font-size:14px;font-weight:600;text-align:left">
        <span style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px">
          <i data-lucide="bell" width="18" height="18"></i>
          <span id="ff-bell-dot" style="${blueDotCss};top:-2px;right:-2px"></span>
        </span>
        <span class="flex-1">Notifications</span>
        <span id="ff-bell-count" class="muted text-xs"></span>
      </button>
      <button id="ff-friends-btn" type="button" style="width:100%;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;color:#fff;font-size:14px;font-weight:600;text-align:left;margin-top:2px">
        <span style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px">
          <i data-lucide="users" width="18" height="18"></i>
          <span id="ff-friends-dot" style="${blueDotCss};top:-2px;right:-2px"></span>
        </span>
        <span class="flex-1">Friends</span>
        <span id="ff-friends-count" class="muted text-xs"></span>
      </button>
    </div>
  `;
  document.body.append(wrap);
  C?.icons?.();
  updateBadges();
}

function setMenuOpen(open) {
  menuOpen = !!open;
  const drop = document.getElementById('ff-menu-drop');
  const toggle = document.getElementById('ff-menu-toggle');
  if (!drop || !toggle) return;
  drop.style.display = menuOpen ? 'block' : 'none';
  toggle.setAttribute('aria-expanded', String(menuOpen));
  toggle.querySelector('svg,i')?.style && (toggle.style.borderColor = menuOpen ? 'rgba(56,189,248,.55)' : 'var(--line)');
}

function updateBadges() {
  const u = C?.S?.user;
  const incomingReqs = u ? friendships.filter(f => f.status === 'pending' && f.fromUid !== u.uid).length : 0;
  const unreadNotifs = notifs.filter(n => !n.read).length;
  const totalUnread = incomingReqs + unreadNotifs;

  const menuDot = document.getElementById('ff-menu-dot');
  const bellDot = document.getElementById('ff-bell-dot');
  const bellCount = document.getElementById('ff-bell-count');
  const frDot = document.getElementById('ff-friends-dot');
  const frCount = document.getElementById('ff-friends-count');

  if (menuDot) menuDot.style.display = totalUnread > 0 ? 'block' : 'none';
  if (bellDot) bellDot.style.display = totalUnread > 0 ? 'block' : 'none';
  if (bellCount) bellCount.textContent = totalUnread > 0 ? String(totalUnread) : '';

  if (frDot) frDot.style.display = incomingReqs > 0 ? 'block' : 'none';
  if (frCount) frCount.textContent = incomingReqs > 0 ? `${incomingReqs} new` : '';
}

// ---------- Friends Modal & Full-Screen Friend Profile Stats ----------
function openFriendsModal() {
  setMenuOpen(false);
  const u = C?.S?.user;
  if (!u) {
    return C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">Friends</h3><button type="button" class="btn btn-ghost" style="min-height:38px" data-fr="mclose">Close</button></div>
      <p class="muted text-sm">Sign in on the Profile tab to get your friend code, add friends, and compare shared exercises.</p>`);
  }

  const accepted = friendships.filter(f => f.status === 'accepted');
  const incoming = friendships.filter(f => f.status === 'pending' && f.fromUid !== u.uid);
  const outgoing = friendships.filter(f => f.status === 'pending' && f.fromUid === u.uid);

  C.modal(`<div id="friends-sheet">
    <div class="flex justify-between items-center mb-3">
      <h3 class="text-lg font-bold">Friends</h3>
      <button type="button" class="btn btn-ghost" style="min-height:38px" data-fr="mclose">Close</button>
    </div>
    <div class="glass p-3 mb-3 flex items-center justify-between gap-2">
      <div><p class="muted text-[11px]">Your code (${esc(me?.username || '')})</p><b style="color:var(--cyan);letter-spacing:.05em">${esc(me?.friendCode || '')}</b></div>
      <div class="flex gap-1.5">
        <button type="button" class="chip" style="min-height:34px" data-fr="copycode"><i data-lucide="copy" width="13"></i>Copy</button>
        <button type="button" class="chip" style="min-height:34px" data-fr="sharecode"><i data-lucide="share-2" width="13"></i>Share</button>
      </div>
    </div>
    <div class="flex gap-2 mb-4">
      <input id="fr-modal-code" placeholder="Add friend code (FF-XXXXXX)" maxlength="12" autocapitalize="characters" style="text-transform:uppercase">
      <button type="button" class="btn btn-primary shrink-0" style="min-height:48px" data-fr="addmodal">Add</button>
    </div>

    ${incoming.length ? `<p class="text-xs font-semibold mb-2" style="color:var(--cyan)">Incoming requests (${incoming.length})</p>
      ${incoming.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        return `<div class="glass p-3 mb-2 flex items-center justify-between gap-2"><div class="min-w-0"><b class="block truncate">${esc(fp?.username || 'Athlete')}</b><span class="muted text-xs">${esc(fp?.friendCode || '')}</span></div>
        <div class="flex gap-1.5 shrink-0"><button type="button" class="btn btn-primary" style="min-height:34px;padding:0 12px;font-size:13px" data-fr="accept" data-pid="${esc(f.id)}">Accept</button><button type="button" class="btn btn-ghost" style="min-height:34px;padding:0 10px;font-size:13px" data-fr="decline" data-pid="${esc(f.id)}">✕</button></div></div>`;
      }).join('')}` : ''}

    <p class="muted text-xs mb-2">Added friends (${accepted.length}) — tap to view full profile</p>
    ${accepted.length ? `<div style="max-height:44vh;overflow-y:auto">
      ${accepted.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        const fStreak = fp?.streak ?? 0;
        return `<button type="button" class="glass p-3 mb-2 w-full flex items-center justify-between gap-2 text-left" data-fr="viewfriend" data-fid="${esc(fid)}" data-pid="${esc(f.id)}">
          <div class="min-w-0"><b class="block truncate">${esc(fp?.username || 'Friend')}</b><span class="muted text-xs">${esc(fp?.friendCode || '')} · 🔥 ${fStreak}w streak</span></div>
          <span class="muted text-xs flex items-center gap-1 shrink-0">View profile <i data-lucide="chevron-right" width="15"></i></span>
        </button>`;
      }).join('')}
    </div>` : '<p class="muted text-sm py-3">No friends added yet. Share your code or enter a friend\'s code above.</p>'}

    ${outgoing.length ? `<p class="muted text-xs mt-3">Pending sent: ${outgoing.map(f => esc(friendProfiles.get(f.users.find(x => x !== u.uid))?.username || 'Sent')).join(', ')}</p>` : ''}
  </div>`);
}

function closeFullFriendScreen() {
  document.getElementById('ff-friend-fullscreen')?.remove();
}

function openFriendProfileModal(fid, pid) {
  setMenuOpen(false);
  C.closeModal();
  closeFullFriendScreen();

  const fp = friendProfiles.get(fid);
  if (!fp) return C.toast('Loading friend profile…');

  const myName = me?.username || 'You';
  const friendName = fp.username || 'Friend';
  const myStreak = computeStreak();
  const friendStreak = Number.isFinite(fp.streak) ? fp.streak : 0;

  const myStats = computeMyStats();
  const fStats = fp.stats || {};

  // Only show exercises both you and this friend have logged
  const sharedExIds = Object.keys(myStats).filter(id => fStats[id]).sort((a, b) => (myStats[a].name || '').localeCompare(myStats[b].name || ''));

  const scoreOf = (st, trk) => {
    if (!st) return 0;
    if (trk === 'weighted_reps') return st.e1rm || 0;
    if (trk === 'bodyweight_reps') return st.reps || 0;
    return st.dist > 0 ? st.dist : (st.dur || 0);
  };

  const fmtStat = (st, trk) => {
    if (!st) return '—';
    if (trk === 'weighted_reps') return `${(st.e1rm || 0).toFixed(1)} kg 1RM (${st.weight}×${st.reps})`;
    if (trk === 'bodyweight_reps') return `${st.reps || 0} reps`;
    return st.dist > 0 ? `${st.dist} km · ${fmtDur(st.dur || 0)}` : fmtDur(st.dur || 0);
  };

  let myWins = 0, friendWins = 0;
  for (const id of sharedExIds) {
    const trk = myStats[id].tracking;
    const ms = scoreOf(myStats[id], trk), fs = scoreOf(fStats[id], trk);
    if (ms > fs) myWins++;
    else if (fs > ms) friendWins++;
  }

  const overlay = document.createElement('div');
  overlay.id = 'ff-friend-fullscreen';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:70;background:var(--bg,#0a0a0f);overflow-y:auto;padding:calc(env(safe-area-inset-top,0px) + 16px) 16px calc(env(safe-area-inset-bottom,0px) + 28px)';

  overlay.innerHTML = `<div style="max-width:540px;margin:0 auto">
    <div class="flex justify-between items-center mb-4">
      <button type="button" class="btn btn-ghost" style="min-height:40px;padding:0 14px" data-fr="backtofriends"><i data-lucide="arrow-left" width="16"></i>Friends</button>
      <button type="button" class="btn btn-ghost" style="min-height:40px;padding:0 14px" data-fr="closefull">Close</button>
    </div>

    <section class="glass p-5 mb-4" style="border-color:rgba(34,211,238,.35)">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="muted text-xs uppercase tracking-wider">Friend Profile</p>
          <h2 class="text-2xl font-bold mt-0.5">${esc(friendName)}</h2>
          <p class="muted text-xs mt-0.5">${esc(fp.friendCode || '')}</p>
        </div>
        <div class="glass px-4 py-2.5 flex items-center gap-2 shrink-0" style="border-color:rgba(251,191,36,.35)">
          <span class="text-2xl">🔥</span>
          <div><b class="text-xl leading-none block">${friendStreak}</b><span class="muted text-[11px] leading-tight">week<br>streak</span></div>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5 mt-4 pt-4 border-t" style="border-color:var(--line)">
        <div class="glass p-3">
          <p class="muted text-[11px]">Weekly streak comparison</p>
          <p class="text-xs mt-1"><span style="color:var(--cyan)">You (${esc(myName)}):</span> <b>${myStreak}w</b></p>
          <p class="text-xs mt-0.5"><span>${esc(friendName)}:</span> <b>${friendStreak}w</b></p>
        </div>
        <div class="glass p-3">
          <p class="muted text-[11px]">Shared lifts head-to-head</p>
          <p class="text-xs mt-1"><span style="color:var(--cyan)">You lead:</span> <b>${myWins}</b></p>
          <p class="text-xs mt-0.5"><span>${esc(friendName)} leads:</span> <b>${friendWins}</b></p>
        </div>
      </div>
    </section>

    <div class="flex items-center justify-between mb-2">
      <b>Shared exercises (${sharedExIds.length})</b>
      <span class="muted text-xs">Only exercises you both log</span>
    </div>

    ${sharedExIds.length ? `<div class="space-y-2.5">
      ${sharedExIds.map(id => {
        const m = myStats[id], f = fStats[id], trk = m.tracking;
        const ms = scoreOf(m, trk), fs = scoreOf(f, trk);
        const iLead = ms > fs, fLeads = fs > ms;
        const badge = iLead
          ? `<span class="pill" style="color:var(--emerald);background:rgba(52,211,153,.15)">You're ahead</span>`
          : fLeads
            ? `<span class="pill" style="color:#fbbf24;background:rgba(245,158,11,.15)">${esc(friendName)} leads</span>`
            : `<span class="pill">Tied</span>`;

        return `<div class="glass p-4">
          <div class="flex items-center justify-between gap-2 mb-2.5">
            <b class="text-base">${esc(m.name || getEx(id)?.name || id)}</b>
            ${badge}
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div class="p-2.5 rounded-xl" style="background:${iLead ? 'rgba(52,211,153,.10)' : 'rgba(255,255,255,.03)'};border:1px solid ${iLead ? 'rgba(52,211,153,.35)' : 'var(--line)'}">
              <span class="block text-[11px] font-semibold" style="color:var(--cyan)">You · ${esc(myName)}</span>
              <b class="block text-sm mt-0.5">${esc(fmtStat(m, trk))}</b>
            </div>
            <div class="p-2.5 rounded-xl" style="background:${fLeads ? 'rgba(245,158,11,.10)' : 'rgba(255,255,255,.03)'};border:1px solid ${fLeads ? 'rgba(245,158,11,.35)' : 'var(--line)'}">
              <span class="block text-[11px] font-semibold muted">${esc(friendName)}</span>
              <b class="block text-sm mt-0.5">${esc(fmtStat(f, trk))}</b>
            </div>
          </div>
        </div>`;
      }).join('')}
    </div>` : '<div class="glass p-5 text-center"><p class="muted text-sm">No shared exercises yet. Log any of the same exercises as ' + esc(friendName) + ' to compare stats here.</p></div>'}

    <button type="button" class="btn btn-ghost w-full mt-6" style="color:#f87171;border-color:rgba(248,113,113,.35)" data-fr="unadd" data-pid="${esc(pid)}">Unadd ${esc(friendName)}</button>
  </div>`;

  document.body.append(overlay);
  C?.icons?.();
}

// ---------- Notifications Inbox Modal ----------
async function openNotifModal() {
  setMenuOpen(false);
  const u = C?.S?.user;
  const incoming = u ? friendships.filter(f => f.status === 'pending' && f.fromUid !== u.uid) : [];
  C.modal(`<div id="notif-sheet">
    <div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">Notifications</h3>
      <div class="flex gap-2">${notifs.length ? `<button type="button" class="chip" data-fr="clearnotifs">Clear</button>` : ''}<button type="button" class="btn btn-ghost" style="min-height:38px" data-fr="mclose">Close</button></div>
    </div>
    ${incoming.length ? `<p class="text-xs font-semibold mb-2" style="color:var(--cyan)">Friend requests</p>
      ${incoming.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        return `<div class="glass p-3 mb-2 flex items-center justify-between gap-2"><div class="min-w-0"><b class="block truncate">${esc(fp?.username || 'Athlete')}</b><span class="muted text-xs">${esc(fp?.friendCode || '')}</span></div>
        <div class="flex gap-1.5 shrink-0"><button type="button" class="btn btn-primary" style="min-height:36px;padding:0 12px;font-size:13px" data-fr="accept" data-pid="${esc(f.id)}">Accept</button><button type="button" class="btn btn-ghost" style="min-height:36px;padding:0 10px;font-size:13px" data-fr="decline" data-pid="${esc(f.id)}">Decline</button></div></div>`;
      }).join('')}` : ''}
    ${notifs.length ? `<div class="mt-2" style="max-height:52vh;overflow-y:auto">${notifs.map(n => `<div class="py-2.5 border-t" style="border-color:var(--line)">
      <div class="flex justify-between items-start gap-2"><b>${esc(n.title)}</b><span class="muted text-[11px] shrink-0">${n.createdAt ? fmt(new Date(n.createdAt).toISOString().slice(0, 10)) : ''}</span></div>
      <p class="muted text-xs mt-0.5">${esc(n.body)}</p></div>`).join('')}</div>`
    : (!incoming.length ? '<p class="muted text-sm py-4">No notifications yet. Friend requests and new PRs appear here.</p>' : '')}
  </div>`);

  if (u && fb.db) {
    const { doc, updateDoc } = fb.m;
    for (const n of notifs.filter(x => !x.read)) {
      n.read = true;
      updateDoc(doc(fb.db, `notifications/${u.uid}/items/${n.id}`), { read: true }).catch(() => { });
    }
  } else {
    notifs.forEach(n => n.read = true);
    lset('notifs', notifs);
  }
  updateBadges();
}

// ---------- Click & Change Handlers ----------
document.addEventListener('change', e => {
  if (e.target.dataset?.fr === 'lbex') { lbEx = e.target.value; C.render(); }
});

function click(e) {
  if (e.target.closest('#ff-menu-toggle')) {
    e.stopPropagation();
    return setMenuOpen(!menuOpen);
  }
  if (e.target.closest('#ff-bell')) return openNotifModal();
  if (e.target.closest('#ff-friends-btn')) return openFriendsModal();
  if (menuOpen && !e.target.closest('#ff-menu-wrap')) setMenuOpen(false);

  const b = e.target.closest('[data-fr]'); if (!b) return;
  const act = b.dataset.fr;

  if (act === 'mclose') return C.closeModal();
  if (act === 'closefull') return closeFullFriendScreen();
  if (act === 'backtofriends') { closeFullFriendScreen(); return openFriendsModal(); }
  if (act === 'openfriends') return openFriendsModal();
  if (act === 'viewfriend') return openFriendProfileModal(b.dataset.fid, b.dataset.pid);
  if (act === 'editname') {
    const cur = me?.username || '';
    return C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">Edit username</h3><button type="button" class="btn btn-ghost" style="min-height:38px" data-fr="mclose">Cancel</button></div>
      <input id="fr-uname" value="${esc(cur)}" maxlength="24" placeholder="Your username" class="mb-3">
      <div class="flex gap-2">
        <button type="button" class="btn btn-ghost flex-1" data-fr="randname">Randomize</button>
        <button type="button" class="btn btn-primary flex-1" data-fr="savename">Save</button>
      </div>`);
  }
  if (act === 'randname') {
    const inp = document.getElementById('fr-uname');
    if (inp) inp.value = genUsername();
  }
  if (act === 'savename') {
    const val = document.getElementById('fr-uname')?.value?.trim();
    if (!val) return C.toast('Enter a username');
    if (me && C?.S?.user && fb.db) {
      me.username = val.slice(0, 24);
      lset('pubProfile', me);
      fb.m.setDoc(fb.m.doc(fb.db, `publicProfiles/${C.S.user.uid}`), { username: me.username, updatedAt: Date.now() }, { merge: true }).catch(console.warn);
    }
    C.closeModal(); C.render(); C.toast('Username updated');
  }
  if (act === 'copycode') {
    if (!me?.friendCode) return;
    navigator.clipboard?.writeText(me.friendCode).then(() => C.toast(`Copied ${me.friendCode}`)).catch(() => prompt('Your friend code:', me.friendCode));
  }
  if (act === 'sharecode') {
    if (!me?.friendCode) return;
    const url = `${location.origin}${location.pathname}?addfriend=${encodeURIComponent(me.friendCode)}`;
    if (navigator.share) navigator.share({ title: 'Add me on FitFlow', text: `Add me on FitFlow (${me.friendCode}) to compare workouts!`, url }).catch(() => { });
    else navigator.clipboard?.writeText(url).then(() => C.toast('Friend invite link copied')).catch(() => prompt('Copy invite link:', url));
  }
  if (act === 'add') {
    const inp = document.getElementById('fr-code-in');
    if (inp) { sendFriendRequest(inp.value); inp.value = ''; }
  }
  if (act === 'addmodal') {
    const inp = document.getElementById('fr-modal-code');
    if (inp) { sendFriendRequest(inp.value); inp.value = ''; }
  }
  if (act === 'accept') acceptRequest(b.dataset.pid);
  if (act === 'decline' || act === 'remove') declineOrRemoveFriend(b.dataset.pid);
  if (act === 'unadd') {
    if (confirm('Unadd this friend? You will no longer see each other on the leaderboard.')) {
      closeFullFriendScreen();
      declineOrRemoveFriend(b.dataset.pid, true);
    }
  }
  if (act === 'clearnotifs') {
    const u = C?.S?.user;
    if (u && fb.db) {
      const { doc, deleteDoc } = fb.m;
      notifs.forEach(n => deleteDoc(doc(fb.db, `notifications/${u.uid}/items/${n.id}`)).catch(() => { }));
    }
    notifs = []; lset('notifs', []); updateBadges(); C.closeModal();
  }
}
