// Mutual two-way friends, randomized usernames & shareable friend codes, shared-exercises-only leaderboard, notification bell & floating friends button.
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
let pendingCode = null, lbEx = '';

export function init(ctx) {
  C = ctx;
  ensureFloatingButtons();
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

// ---------- compute local bests per exercise ----------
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

// ---------- Persistent Floating Bell & Friends Button (all pages) ----------
function ensureFloatingButtons() {
  const baseCss = 'position:fixed;right:14px;z-index:45;width:42px;height:42px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:rgba(20,20,30,.78);backdrop-filter:blur(14px);border:1px solid var(--line);color:#fff';
  const badgeCss = 'display:none;position:absolute;top:-3px;right:-3px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;font-size:11px;font-weight:700;align-items:center;justify-content:center';

  if (!document.getElementById('ff-bell')) {
    const bell = document.createElement('button');
    bell.id = 'ff-bell';
    bell.type = 'button';
    bell.setAttribute('aria-label', 'Notifications');
    bell.style.cssText = `${baseCss};top:calc(env(safe-area-inset-top,0px) + 12px)`;
    bell.innerHTML = `<i data-lucide="bell" width="18" height="18"></i><span id="ff-bell-badge" style="${badgeCss};background:#ef4444;color:#fff"></span>`;
    document.body.append(bell);
  }

  if (!document.getElementById('ff-friends-btn')) {
    const frBtn = document.createElement('button');
    frBtn.id = 'ff-friends-btn';
    frBtn.type = 'button';
    frBtn.setAttribute('aria-label', 'Friends');
    frBtn.style.cssText = `${baseCss};top:calc(env(safe-area-inset-top,0px) + 62px)`;
    frBtn.innerHTML = `<i data-lucide="users" width="18" height="18"></i><span id="ff-friends-badge" style="${badgeCss};background:var(--cyan);color:#09090b"></span>`;
    document.body.append(frBtn);
  }

  C?.icons?.();
  updateBadges();
}

function updateBadges() {
  const u = C?.S?.user;
  const incomingReqs = u ? friendships.filter(f => f.status === 'pending' && f.fromUid !== u.uid).length : 0;
  const unreadNotifs = notifs.filter(n => !n.read).length;

  const bellBadge = document.getElementById('ff-bell-badge');
  if (bellBadge) {
    const total = incomingReqs + unreadNotifs;
    bellBadge.style.display = total > 0 ? 'flex' : 'none';
    bellBadge.textContent = total > 9 ? '9+' : String(total);
  }

  const frBadge = document.getElementById('ff-friends-badge');
  if (frBadge) {
    frBadge.style.display = incomingReqs > 0 ? 'flex' : 'none';
    frBadge.textContent = incomingReqs > 9 ? '9+' : String(incomingReqs);
  }
}

// ---------- Friends Modal & Friend Profile Stats Sheet ----------
function openFriendsModal() {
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

    <p class="muted text-xs mb-2">Added friends (${accepted.length}) — tap to view stats</p>
    ${accepted.length ? `<div style="max-height:44vh;overflow-y:auto">
      ${accepted.map(f => {
        const fid = f.users.find(x => x !== u.uid), fp = friendProfiles.get(fid);
        return `<button type="button" class="glass p-3 mb-2 w-full flex items-center justify-between gap-2 text-left" data-fr="viewfriend" data-fid="${esc(fid)}" data-pid="${esc(f.id)}">
          <div class="min-w-0"><b class="block truncate">${esc(fp?.username || 'Friend')}</b><span class="muted text-xs">${esc(fp?.friendCode || '')}</span></div>
          <span class="muted text-xs flex items-center gap-1 shrink-0">View profile <i data-lucide="chevron-right" width="15"></i></span>
        </button>`;
      }).join('')}
    </div>` : '<p class="muted text-sm py-3">No friends added yet. Share your code or enter a friend\'s code above.</p>'}

    ${outgoing.length ? `<p class="muted text-xs mt-3">Pending sent: ${outgoing.map(f => esc(friendProfiles.get(f.users.find(x => x !== u.uid))?.username || 'Sent')).join(', ')}</p>` : ''}
  </div>`);
}

function openFriendProfileModal(fid, pid) {
  const fp = friendProfiles.get(fid);
  if (!fp) return C.toast('Loading friend profile…');
  const myStats = computeMyStats();
  const fStats = fp.stats || {};

  // Only show exercises both you and this friend have logged
  const sharedExIds = Object.keys(myStats).filter(id => fStats[id]).sort((a, b) => (myStats[a].name || '').localeCompare(myStats[b].name || ''));

  const fmtStat = (st, trk) => {
    if (!st) return '—';
    if (trk === 'weighted_reps') return `${(st.e1rm || 0).toFixed(1)} kg 1RM (${st.weight}×${st.reps})`;
    if (trk === 'bodyweight_reps') return `${st.reps || 0} reps`;
    return st.dist > 0 ? `${st.dist} km · ${fmtDur(st.dur || 0)}` : fmtDur(st.dur || 0);
  };

  C.modal(`<div id="friend-detail-sheet">
    <div class="flex justify-between items-center mb-3">
      <button type="button" class="btn btn-ghost" style="min-height:38px;padding:0 12px" data-fr="openfriends"><i data-lucide="arrow-left" width="16"></i>Back</button>
      <button type="button" class="btn btn-ghost" style="min-height:38px" data-fr="mclose">Close</button>
    </div>
    <div class="glass p-4 mb-3 flex items-center justify-between gap-2">
      <div><h3 class="text-xl font-bold">${esc(fp.username || 'Friend')}</h3><p class="muted text-xs">${esc(fp.friendCode || '')}</p></div>
      <span class="pill" style="color:var(--cyan);background:rgba(34,211,238,.12)">${sharedExIds.length} shared lift${sharedExIds.length === 1 ? '' : 's'}</span>
    </div>
    <p class="muted text-xs mb-2">Shared exercises comparison (You vs ${esc(fp.username || 'Friend')})</p>
    ${sharedExIds.length ? `<div style="max-height:42vh;overflow-y:auto">
      ${sharedExIds.map(id => {
        const m = myStats[id], f = fStats[id], trk = m.tracking;
        return `<div class="py-2.5 border-t" style="border-color:var(--line)">
          <b class="block text-sm">${esc(m.name || getEx(id)?.name || id)}</b>
          <div class="flex justify-between text-xs mt-1">
            <span style="color:var(--cyan)">You: ${esc(fmtStat(m, trk))}</span>
            <span>${esc(fp.username || 'Friend')}: <b>${esc(fmtStat(f, trk))}</b></span>
          </div>
        </div>`;
      }).join('')}
    </div>` : '<p class="muted text-sm py-3">No shared exercises yet. Log any of the same exercises to compare stats here.</p>'}
    <button type="button" class="btn btn-ghost w-full mt-4" style="color:#f87171;border-color:rgba(248,113,113,.3)" data-fr="unadd" data-pid="${esc(pid)}">Unadd friend</button>
  </div>`);
}

// ---------- Notifications Inbox Modal ----------
async function openNotifModal() {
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
  if (e.target.closest('#ff-bell')) return openNotifModal();
  if (e.target.closest('#ff-friends-btn')) return openFriendsModal();
  const b = e.target.closest('[data-fr]'); if (!b) return;
  const act = b.dataset.fr;

  if (act === 'mclose') return C.closeModal();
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
