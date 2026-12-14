import * as planner from './planner.js';
import * as player from './workout-player.js';
import * as exdb from './exercises-db.js';
import * as analytics from './analytics.js';
import * as settings from './settings.js';
import * as friends from './friends.js';
import { fb, initFirebase, signInGoogle, signInEmail, signUpEmail, resetPassword, signOutUser, onUser } from './firebase-config.js';
const $ = s => document.querySelector(s), DAYS = ['mon','tue','wed','thu','fri','sat','sun'], LBL = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const TABS = ['home','workouts','progress','profile'];
const LS = { get:(k,d)=>{try{return JSON.parse(localStorage.getItem('ff:'+k))??d}catch{return d}}, set:(k,v)=>localStorage.setItem('ff:'+k,JSON.stringify(v)) };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const getTab = () => {
  const h = location.hash.slice(1);
  if (TABS.includes(h)) return h;
  const s = sessionStorage.getItem('ff:tab');
  return TABS.includes(s) ? s : 'home';
};
const ex = (name,muscle,tracking,sets,reps,weight,restSec,durationSec=0) => ({exId:name.toLowerCase().replace(/\W+/g,'-'),name,muscle,tracking,sets,reps,weight,restSec,durationSec,cue:''});
const DEMO = [{id:'r1',name:'Upper Body',type:'Strength',exercises:[ex('Bench Press','Chest','weighted_reps',4,10,40,150),ex('Pull-Ups','Back','bodyweight_reps',3,8,0,90),ex('Overhead Press','Shoulders','weighted_reps',3,10,25,120),ex('Plank','Core','timed',3,0,0,45,60)]},
 {id:'r2',name:'Home Core',type:'Core',exercises:[ex('Plank','Core','timed',3,0,0,45,60),ex('Crunches','Core','bodyweight_reps',3,20,0,45)]}];
const S = { tab:getTab(), mode:LS.get('mode',null), user:LS.get('userCache',null), routines:LS.get('routines',DEMO), schedule:LS.get('schedule',{mon:'r1',wed:'r2'}), history:LS.get('history',[]) };
const setTab = t => {
  if (!TABS.includes(t)) return;
  S.tab = t;
  sessionStorage.setItem('ff:tab', t);
  if (location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t);
};

// ---------- helpers ----------
const estMin = r => {
  let s = 0;
  r.exercises.forEach((e, i) => {
    const act = e.tracking === 'timed' ? (e.durationSec || 0) : 40;
    const rest = e.linkNext && i + 1 < r.exercises.length ? 15 : (e.restSec || 0);
    const wu = e.tracking === 'timed' ? 0 : (e.warmup || 0);
    s += wu * 60 + (e.sets || 0) * (act + rest);
  });
  return Math.round(s / 60);
};
const iso = d => new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const todayIdx = () => (new Date().getDay()+6)%7;
const weekDates = () => { const m = new Date(); m.setDate(m.getDate()-todayIdx()); return DAYS.map((_,i)=>{const d=new Date(m); d.setDate(m.getDate()+i); return iso(d)}); };
const routine = id => S.routines.find(r=>r.id===id);
const icons = () => window.lucide && lucide.createIcons();
const toast = t => { const d=document.createElement('div'); d.className='toast glass'; d.textContent=t; document.body.append(d); setTimeout(()=>d.remove(),2600); };
function modal(html){ const r=$('#modal-root'); r.innerHTML=`<div class="overlay"><div class="sheet glass">${html}</div></div>`; r.firstChild.onclick=e=>{if(e.target===r.firstChild)closeModal()}; icons(); }
const closeModal = () => $('#modal-root').innerHTML='';
const startRoutine = id => { closeModal(); player.start(id); };

// ---------- shareable workout links ----------
function encodeWorkout(r) {
  const usedIds = new Set(r.exercises.map(e => e.exId));
  const customDefs = (exdb.state?.custom || []).filter(c => usedIds.has(c.id));
  const payload = {
    v: 1,
    name: r.name,
    type: r.type || 'Strength',
    exercises: r.exercises.map(({ exId, name, muscle, tracking, sets, reps, weight, restSec, durationSec, warmup, linkNext, cue }) => ({
      exId, name, muscle, tracking, sets, reps, weight, restSec, durationSec: durationSec || 0,
      ...(warmup ? { warmup } : {}),
      ...(linkNext ? { linkNext: true } : {}),
      cue: cue || ''
    })),
    ...(customDefs.length ? { custom: customDefs } : {})
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let bin = '';
  bytes.forEach(b => bin += String.fromCharCode(b));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeWorkout(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!data || typeof data.name !== 'string' || !Array.isArray(data.exercises) || !data.exercises.length) throw 0;
  return data;
}

function shareRoutine(id) {
  const r = routine(id);
  if (!r) return;
  const url = `${location.origin}${location.pathname}?import=${encodeWorkout(r)}`;
  if (navigator.share) {
    navigator.share({ title: `FitFlow: ${r.name}`, text: `Import "${r.name}" into FitFlow`, url }).catch(() => {});
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).then(() => toast('Share link copied to clipboard')).catch(() => prompt('Copy this workout link:', url));
  } else {
    prompt('Copy this workout link:', url);
  }
}
window.ffShareRoutine = shareRoutine;

let pendingImport = null;
function readImportParam() {
  const params = new URLSearchParams(location.search);
  const raw = params.get('import');
  if (!raw) return;
  history.replaceState(null, '', location.pathname + location.hash);
  try { pendingImport = decodeWorkout(raw); } catch { toast('Invalid workout share link'); }
}

function showPendingImport() {
  if (!pendingImport) return;
  const data = pendingImport;
  pendingImport = null;
  const est = estMin(data);
  modal(`<p class="pill mb-2">Shared workout</p>
   <h3 class="text-xl font-bold">${esc(data.name)}</h3>
   <p class="muted text-sm mb-3">${esc(data.type || 'Strength')} · ~${est} min · ${data.exercises.length} exercises</p>
   <div class="mb-4" style="max-height:42vh;overflow-y:auto">
    ${data.exercises.map(e => `<div class="flex justify-between py-2.5 border-t" style="border-color:var(--line)"><span>${esc(e.name)}</span><span class="muted text-sm">${e.sets} × ${e.tracking==='timed' ? e.durationSec+'s' : e.reps+' reps'}</span></div>`).join('')}
   </div>
   <div class="flex gap-2">
    <button type="button" class="btn btn-ghost flex-1" id="imp-cancel">Cancel</button>
    <button type="button" class="btn btn-primary flex-1" id="imp-save">Save workout</button>
   </div>`);
  $('#imp-cancel').onclick = closeModal;
  $('#imp-save').onclick = () => {
    if (Array.isArray(data.custom) && data.custom.length) {
      const map = new Map((exdb.state.custom || []).map(c => [c.id, c]));
      data.custom.forEach(c => { if (c?.id && c.name && !map.has(c.id)) map.set(c.id, c); });
      exdb.state.custom = [...map.values()];
      exdb.reloadCustom();
      save('custom');
    }
    const newRoutine = {
      id: 'r' + Date.now().toString(36),
      name: data.name.slice(0, 60),
      type: data.type || 'Strength',
      shared: true,
      updatedAt: Date.now(),
      exercises: data.exercises.map(e => ({
        exId: String(e.exId || e.name.toLowerCase().replace(/\W+/g, '-')),
        name: String(e.name || 'Exercise').slice(0, 60),
        muscle: String(e.muscle || 'Full Body'),
        tracking: ['weighted_reps','bodyweight_reps','timed'].includes(e.tracking) ? e.tracking : 'weighted_reps',
        sets: Math.max(1, Math.min(20, +e.sets || 3)),
        reps: Math.max(0, Math.min(200, +e.reps || 10)),
        weight: Math.max(0, Math.min(1000, +e.weight || 0)),
        restSec: Math.max(0, Math.min(600, +e.restSec || 90)),
        durationSec: Math.max(0, Math.min(3600, +e.durationSec || 0)),
        warmup: Math.max(0, Math.min(10, +e.warmup || 0)),
        linkNext: !!e.linkNext,
        cue: String(e.cue || '').slice(0, 80)
      }))
    };
    S.routines.push(newRoutine);
    save('routines', [newRoutine]);
    closeModal();
    setTab('workouts');
    render();
    toast(`Saved "${newRoutine.name}"`);
  };
}

function authMsg(e){
  const c = e?.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found')) return 'Incorrect email or password. If you signed up with Google, use Google or tap Forgot login.';
  if (c.includes('invalid-email')) return 'Please enter a valid email address.';
  if (c.includes('missing-password')) return 'Please enter your password.';
  if (c.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (c.includes('email-already-in-use')) return 'An account with this email already exists. Tap Sign in or Forgot login.';
  if (c.includes('popup-blocked')) return 'Popup blocked by browser. Allow popups or use Email & Password below.';
  if (c.includes('popup-closed') || c.includes('cancelled-popup')) return 'Google sign-in was closed before finishing.';
  if (c.includes('unauthorized-continue-uri') || c.includes('unauthorized-domain')) return 'Add beegmahnwork.github.io to Firebase Auth → Settings → Authorized domains.';
  return e?.message || c || 'Sign-in failed.';
}

// ---------- views ----------
const views = {
  home(){
    const t=todayIdx(), r=routine(S.schedule[DAYS[t]]), wk=weekDates(), done=d=>S.history.some(h=>h.date===d);
    const name = S.user?.displayName?.split(' ')[0] || S.user?.email?.split('@')[0] || 'there';
    return `<div class="enter" style="padding-top:34px">
     <div class="flex items-center justify-between"><div><h1 class="text-2xl font-bold">Hello, ${esc(name)}</h1><p class="muted text-sm">Ready for today's session?</p></div>
      <div class="glass px-4 py-2 flex items-center gap-2"><span class="text-2xl">🔥</span><b class="text-xl">${settings.streak()}</b><span class="muted text-xs leading-tight">week<br>streak</span></div></div>
     <section class="glass p-5 mt-5" style="border-color:rgba(34,211,238,.35)">
      ${r?`<p class="muted text-sm">Today's workout</p><h2 class="text-xl font-bold">${esc(r.name)}</h2>
       <p class="muted text-sm mb-3">${esc(r.type)} · ~${estMin(r)} min · ${r.exercises.length} exercises</p>
       ${r.exercises.map(e=>`<div class="flex justify-between py-3 border-t" style="border-color:var(--line)"><span>${esc(e.name)}</span><span class="muted text-sm">${e.sets} × ${e.tracking==='timed'?e.durationSec+'s':e.reps+' reps'}</span></div>`).join('')}
       <button class="btn btn-primary w-full mt-4" data-start="${r.id}"><i data-lucide="play"></i>Begin workout</button>`
      :`<h2 class="text-xl font-bold">Rest day</h2><p class="muted text-sm mt-1">Nothing scheduled today. You can still run any routine.</p>`}
      <button class="btn btn-ghost w-full mt-3" id="any"><i data-lucide="list-plus"></i>Start any routine</button></section>
     <section class="glass p-4 mt-5"><div class="flex justify-between mb-2"><b>This week</b><span class="muted text-sm">${wk.filter(done).length} done</span></div>
      <div class="week-strip">${DAYS.map((d,i)=>{const rr=routine(S.schedule[d]);return `<button class="day ${i===t?'today':''}" data-day="${i}"><span class="muted">${LBL[i]}</span>
       <span class="dot ${done(wk[i])?'done':''}">${done(wk[i])?'<i data-lucide="check" width="16"></i>':''}</span><span class="text-[11px] muted truncate w-full text-center">${rr?esc(rr.name)+' · '+estMin(rr)+'m':'Rest'}</span></button>`}).join('')}</div></section></div>`;
  },
  workouts:()=>`<div style="padding-top:34px">${planner.workoutsView()}</div>`,
  progress:()=>`<div style="padding-top:34px">${analytics.progressView()}</div>`,
  profile:()=>`<div class="enter" style="padding-top:34px"><h1 class="text-2xl font-bold mb-4">Profile</h1><div class="glass p-5"><p class="muted text-sm">Account & Sync</p>
    <b class="block mt-1">${esc(S.user ? (S.user.email || S.user.displayName) : 'Local mode (this device only)')}</b>
    ${S.user ? `<p class="muted text-xs mt-1">Signed in permanently · cloud sync active</p>` : ''}
    <button class="btn btn-ghost w-full mt-4" id="acct">${S.user ? 'Sign out' : 'Sign in to sync'}</button></div>
    ${friends.profileFriendCard()}
    ${settings.profileSection()}</div>`
};
function render(){
  if (!TABS.includes(S.tab)) S.tab = 'home';
  $('#view').innerHTML = views[S.tab]();
  document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.tab===S.tab));
  if(S.tab==='home') document.querySelector('.week-strip .today')?.scrollIntoView({inline:'center',block:'nearest'});
  icons();
}

// ---------- events ----------
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (TABS.includes(h) && h !== S.tab) { setTab(h); render(); }
});
document.addEventListener('click',e=>{
  const b=e.target.closest('button'); if(!b) return;
  if(b.dataset.tab){setTab(b.dataset.tab);render();scrollTo(0,0)}
  else if(b.dataset.start) startRoutine(b.dataset.start);
  else if(b.dataset.share) shareRoutine(b.dataset.share);
  else if(b.id==='any') modal(`<h3 class="text-lg font-bold mb-3">Start any routine</h3>${S.routines.map(r=>`<button class="btn btn-ghost w-full mb-2 justify-between" data-start="${r.id}"><span>${esc(r.name)}</span><span class="muted text-sm">~${estMin(r)} min</span></button>`).join('')}`);
  else if(b.dataset.day){ const i=+b.dataset.day, r=routine(S.schedule[DAYS[i]]);
    modal(`<h3 class="text-lg font-bold">${LBL[i]}</h3>${r?`<p class="muted mb-4">${esc(r.name)} · ~${estMin(r)} min</p><button class="btn btn-primary w-full mb-2" data-start="${r.id}">Launch</button>`:'<p class="muted mb-4">Rest day.</p>'}<button class="btn btn-ghost w-full" id="edit">Edit this day</button>`); }
  else if(b.id==='edit'){planner.sched()}
  else if(b.id==='acct'){
    if(S.user){
      if(!confirm('Sign out of your account?')) return;
      S.user=null; S.mode='local'; LS.set('userCache',null); LS.set('mode','local');
      signOutUser(); render(); toast('Signed out');
    } else authScreen();
  }
});

// ---------- auth ----------
let fbReady = false, fbInitPromise = null;
async function ensureFirebase() {
  if (fbReady) return true;
  if (!fbInitPromise) return false;
  try {
    return await Promise.race([fbInitPromise, new Promise(res => setTimeout(() => res(false), 8000))]);
  } catch { return false; }
}

function authScreen(){
  modal(`<h3 class="text-xl font-bold">Welcome to FitFlow</h3><p class="muted text-sm mb-4">Sign in to sync across devices, or train locally.</p>
   ${fb.configured?`<button type="button" class="btn btn-ghost w-full mb-3" id="g"><i data-lucide="log-in"></i>Continue with Google</button>
   <input id="em" type="email" autocomplete="email" placeholder="Email" class="mb-2">
   <input id="pw" type="password" autocomplete="current-password" placeholder="Password" class="mb-1">
   <div class="flex justify-end mb-2"><button type="button" class="text-xs muted underline py-1" id="forgot">Forgot login?</button></div>
   <p id="err" class="text-sm mb-2" style="color:#f87171"></p>
   <p id="okmsg" class="text-sm mb-2" style="color:var(--emerald)"></p>
   <div class="flex gap-2"><button type="button" class="btn btn-primary flex-1" id="si">Sign in</button><button type="button" class="btn btn-ghost flex-1" id="su">Create</button></div>`
   :`<p class="pill mb-3">Firebase not configured yet — add your config in firebase-config.js</p>`}
   <button type="button" class="btn btn-ghost w-full mt-3" id="local">Continue offline (local mode)</button>
   <button type="button" class="text-xs muted underline w-full mt-3 py-1" id="reset-auth">Trouble signing in? Reset login cache</button>`);

  $('#local').onclick=()=>{S.mode='local';LS.set('mode','local');closeModal();showPendingImport()};
  $('#reset-auth').onclick=async()=>{
    try{ await signOutUser(); }catch{}
    LS.set('userCache',null);
    if ('caches' in window) {
      const ks = await caches.keys();
      await Promise.all(ks.map(k => caches.delete(k)));
    }
    await new Promise(res=>{ const req=indexedDB.deleteDatabase('firebaseLocalStorageDb'); req.onsuccess=req.onerror=req.onblocked=res; });
    toast('Cache cleared — reloading…');
    setTimeout(()=>location.reload(),600);
  };
  if(!fb.configured) return;

  const setStatus=(err='',ok='')=>{ if($('#err'))$('#err').textContent=err; if($('#okmsg'))$('#okmsg').textContent=ok; };
  const resetG=(msg='')=>{
    const g=$('#g'); if(!g) return;
    g.disabled=false; g.style.opacity=1; g.innerHTML='<i data-lucide="log-in"></i>Continue with Google'; icons();
    if(msg) setStatus(msg,'');
  };

  $('#g').onclick=async()=>{
    const g=$('#g'); g.disabled=true; g.style.opacity=.5; g.textContent='Signing in…'; setStatus();
    if (!(await ensureFirebase())) return resetG('Firebase SDK did not finish loading. Tap "Reset login cache" below once to refresh.');
    const timer=setTimeout(()=>resetG('Google window did not finish. Try again or use Email & Password.'),25000);
    const onVis=()=>{ if(!document.hidden && !S.user){ document.removeEventListener('visibilitychange',onVis); setTimeout(()=>{ if(!S.user && $('#g')) resetG(); },5000); } };
    document.addEventListener('visibilitychange',onVis);
    try{
      await signInGoogle();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',onVis);
      closeModal();
      showPendingImport();
    }catch(e){
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',onVis);
      resetG(authMsg(e));
    }
  };

  const runEmail=(btnId,busyLabel,idleLabel,fn)=>async()=>{
    const em=$('#em').value.trim(), pw=$('#pw').value;
    if(!em) return setStatus('Enter your email address.');
    if(!pw) return setStatus('Enter your password.');
    const btn=$(btnId); btn.disabled=true; btn.textContent=busyLabel; setStatus();
    if (!(await ensureFirebase())) {
      if(btn){ btn.disabled=false; btn.textContent=idleLabel; }
      return setStatus('Firebase SDK did not finish loading. Tap "Reset login cache" below once to refresh.');
    }
    let timer;
    try{
      await Promise.race([
        fn(em,pw),
        new Promise((_,rej)=>{ timer=setTimeout(()=>rej(new Error('Sign-in timed out. Tap "Reset login cache" below or check your connection.')),15000); })
      ]);
      clearTimeout(timer);
      if($('#si')||$('#su')) closeModal();
      showPendingImport();
    }catch(e){
      clearTimeout(timer);
      console.error('Email auth error:',e);
      if(btn){ btn.disabled=false; btn.textContent=idleLabel; }
      setStatus(authMsg(e));
    }
  };

  $('#si').onclick=runEmail('#si','Signing in…','Sign in',signInEmail);
  $('#su').onclick=runEmail('#su','Creating…','Create',signUpEmail);

  $('#forgot').onclick=async()=>{
    const em=$('#em').value.trim();
    if(!em){ $('#em').focus(); return setStatus('Enter your email address above, then tap Forgot login? again.'); }
    const f=$('#forgot'); f.disabled=true; f.textContent='Sending reset…'; setStatus();
    if (!(await ensureFirebase())) {
      f.disabled=false; f.textContent='Forgot login?';
      return setStatus('Firebase SDK did not finish loading. Tap "Reset login cache" below once to refresh.');
    }
    try{
      await resetPassword(em);
      setStatus('',`Password reset link sent to ${em}. Open it in your email to set a new password, then tap Continue to return here.`);
    }catch(e){
      setStatus(authMsg(e));
    }finally{
      f.disabled=false; f.textContent='Forgot login?';
    }
  };
}

// ---------- cloud sync (Firestore; queued offline by persistence) ----------
const COL={history:'history',routines:'routines',custom:'customExercises',cues:'cues'};
const docs=k=>k==='routines'?S.routines:k==='history'?S.history:k==='custom'?exdb.state.custom:Object.entries(exdb.state.cues).map(([id,text])=>({id,text}));
let syncWarned=false;
const onSyncErr=e=>{ console.warn('Sync error:',e); if(!syncWarned && e?.code==='permission-denied'){ syncWarned=true; toast('Cloud sync blocked: publish Firestore Rules in Firebase Console'); } };

function save(k,list){
  if(k==='routines'||k==='schedule'||k==='history') LS.set(k,S[k]); else exdb.persist();
  if(k==='history') friends.syncPublicStats();
  if(!S.user||!fb.db) return;
  const {doc,setDoc}=fb.m, b=`users/${S.user.uid}`;
  if(k==='schedule') setDoc(doc(fb.db,b+'/schedule/main'),S.schedule).catch(onSyncErr);
  else (list||docs(k)).forEach(d=>setDoc(doc(fb.db,`${b}/${COL[k]}/${d.id}`),d).catch(onSyncErr));
}
function remove(id){ if(S.user&&fb.db){const {doc,deleteDoc}=fb.m; deleteDoc(doc(fb.db,`users/${S.user.uid}/routines/${id}`)).catch(onSyncErr)} }

const isDefaultSched = sc => sc && sc.mon==='r1' && !sc.tue && sc.wed==='r2' && !sc.thu && !sc.fri && !sc.sat && !sc.sun;
let unsubs=[], seen={};
function listen(){
  unsubs.forEach(f=>f()); unsubs=[]; seen={};
  const {collection,doc,onSnapshot}=fb.m, b=`users/${S.user.uid}`;

  const col=(k,name,apply,mergeFirst)=>unsubs.push(onSnapshot(collection(fb.db,`${b}/${name}`),s=>{
    const cloud=s.docs.map(d=>d.data());
    if(!seen[k] && mergeFirst){
      if(s.empty){ if(!s.metadata.fromCache) save(k); }
      else mergeFirst(cloud);
    } else {
      if(s.empty){ if(!s.metadata.fromCache){ seen[k]?apply([]):save(k) } }
      else apply(cloud);
    }
    if(!s.metadata.fromCache) seen[k]=1;
    if(!document.querySelector('#player')) render();
  },onSyncErr));

  col('routines','routines',
    v=>{ S.routines=v; LS.set('routines',v); },
    cloud=>{
      const map=new Map(cloud.map(r=>[r.id,r]));
      const toPush=[];
      for(const r of S.routines){
        const c=map.get(r.id);
        if(!c && r.id!=='r1' && r.id!=='r2'){ map.set(r.id,r); toPush.push(r); }
        else if(c && (r.updatedAt||0)>(c.updatedAt||0)){ map.set(r.id,r); toPush.push(r); }
      }
      S.routines=[...map.values()]; LS.set('routines',S.routines);
      if(toPush.length) save('routines',toPush);
    }
  );
  col('history','history',v=>{S.history=v.sort((x,y)=>y.endedAt-x.endedAt);LS.set('history',S.history);friends.syncPublicStats()});
  col('custom','customExercises',
    v=>{exdb.state.custom=v;exdb.persist();exdb.reloadCustom()},
    cloud=>{
      const map=new Map(cloud.map(x=>[x.id,x]));
      const toPush=[];
      for(const x of exdb.state.custom) if(!map.has(x.id)){ map.set(x.id,x); toPush.push(x); }
      exdb.state.custom=[...map.values()]; exdb.persist(); exdb.reloadCustom();
      if(toPush.length) save('custom',toPush);
    }
  );
  col('cues','cues',v=>{exdb.state.cues=Object.fromEntries(v.map(d=>[d.id,d.text]));exdb.persist()});

  unsubs.push(onSnapshot(doc(fb.db,b+'/schedule/main'),s=>{
    if(s.exists()){
      const cloud=s.data();
      if(!seen.schedule && isDefaultSched(cloud) && !isDefaultSched(S.schedule)) save('schedule');
      else { S.schedule=cloud; LS.set('schedule',S.schedule); }
      if(!s.metadata.fromCache) seen.schedule=1;
      if(!document.querySelector('#player')) render();
    } else if(!s.metadata.fromCache) save('schedule');
  },onSyncErr));
}

planner.init({S,modal,closeModal,toast,render,icons,estMin,save,remove,shareRoutine});
player.init({S,modal,closeModal,toast,render,icons,estMin,save});
analytics.init({S,modal,closeModal,toast,render,icons});
settings.init({S,modal,closeModal,toast,render,icons,estMin,save});
friends.init({S,modal,closeModal,toast,render,icons});

// ---------- boot ----------
if('serviceWorker' in navigator){
  let reloaded=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(reloaded||document.querySelector('#player')||$('#modal-root')?.innerHTML) return;
    reloaded=true; location.reload();
  });
  navigator.serviceWorker.register('sw.js').then(reg=>{
    reg.update().catch(()=>{});
    document.addEventListener('visibilitychange',()=>{ if(!document.hidden) reg.update().catch(()=>{}); });
  }).catch(console.warn);
}
navigator.serviceWorker?.addEventListener('message',e=>{ if(e.data?.type==='notif-action') console.log('notif action',e.data.action); });
readImportParam();
friends.readFriendParam();
render();
if (S.mode) showPendingImport();
fbInitPromise = initFirebase().then(ok=>{
  fbReady = !!ok;
  if (fbReady) {
    onUser(u=>{
      if(u){
        S.user=u; S.mode='cloud';
        LS.set('userCache',{uid:u.uid,email:u.email,displayName:u.displayName});
        LS.set('mode','cloud');
        if($('#si')||$('#g')) closeModal();
        listen();
        showPendingImport();
      } else {
        S.user=null; LS.set('userCache',null);
        unsubs.forEach(f=>f()); unsubs=[];
        if(!S.mode) authScreen();
      }
      render();
    });
  } else if(!S.mode) {
    authScreen();
  }
  return fbReady;
});
