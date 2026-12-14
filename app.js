import * as planner from './planner.js';
import * as player from './workout-player.js';
import * as exdb from './exercises-db.js';
import { fb, initFirebase, signInGoogle, signInEmail, signUpEmail, signOutUser, onUser } from './firebase-config.js';
const $ = s => document.querySelector(s), DAYS = ['mon','tue','wed','thu','fri','sat','sun'], LBL = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const LS = { get:(k,d)=>{try{return JSON.parse(localStorage.getItem('ff:'+k))??d}catch{return d}}, set:(k,v)=>localStorage.setItem('ff:'+k,JSON.stringify(v)) };
const ex = (name,muscle,tracking,sets,reps,weight,restSec,durationSec=0) => ({exId:name.toLowerCase().replace(/\W+/g,'-'),name,muscle,tracking,sets,reps,weight,restSec,durationSec,cue:''});
const DEMO = [{id:'r1',name:'Upper Body',type:'Strength',exercises:[ex('Bench Press','Chest','weighted_reps',4,10,40,150),ex('Pull-Ups','Back','bodyweight_reps',3,8,0,90),ex('Overhead Press','Shoulders','weighted_reps',3,10,25,120),ex('Plank','Core','timed',3,0,0,45,60)]},
 {id:'r2',name:'Home Core',type:'Core',exercises:[ex('Plank','Core','timed',3,0,0,45,60),ex('Crunches','Core','bodyweight_reps',3,20,0,45)]}];
const S = { tab:'home', mode:LS.get('mode',null), user:null, routines:LS.get('routines',DEMO), schedule:LS.get('schedule',{mon:'r1',wed:'r2'}), history:LS.get('history',[]) };

// ---------- helpers ----------
const estMin = r => Math.round(r.exercises.reduce((t,e)=>t+e.sets*((e.tracking==='timed'?e.durationSec:40)+e.restSec),0)/60);
const iso = d => new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
const todayIdx = () => (new Date().getDay()+6)%7;
const weekDates = () => { const m = new Date(); m.setDate(m.getDate()-todayIdx()); return DAYS.map((_,i)=>{const d=new Date(m); d.setDate(m.getDate()+i); return iso(d)}); };
const routine = id => S.routines.find(r=>r.id===id);
const icons = () => window.lucide && lucide.createIcons();
const toast = t => { const d=document.createElement('div'); d.className='toast glass'; d.textContent=t; document.body.append(d); setTimeout(()=>d.remove(),2200); };
function modal(html){ const r=$('#modal-root'); r.innerHTML=`<div class="overlay"><div class="sheet glass">${html}</div></div>`; r.firstChild.onclick=e=>{if(e.target===r.firstChild)closeModal()}; icons(); }
const closeModal = () => $('#modal-root').innerHTML='';
const startRoutine = id => { closeModal(); player.start(id); };

// ---------- views ----------
const views = {
  home(){
    const t=todayIdx(), r=routine(S.schedule[DAYS[t]]), wk=weekDates(), done=d=>S.history.some(h=>h.date===d);
    const name = S.user?.displayName?.split(' ')[0] || 'there';
    return `<div class="enter">
     <div class="flex items-center justify-between"><div><h1 class="text-2xl font-bold">Hello, ${name}</h1><p class="muted text-sm">Ready for today's session?</p></div>
      <div class="glass px-4 py-2 flex items-center gap-2"><span class="text-2xl">🔥</span><b class="text-xl">0</b><span class="muted text-xs leading-tight">week<br>streak</span></div></div>
     <section class="glass p-5 mt-5" style="border-color:rgba(34,211,238,.35)">
      ${r?`<p class="muted text-sm">Today's workout</p><h2 class="text-xl font-bold">${r.name}</h2>
       <p class="muted text-sm mb-3">${r.type} · ~${estMin(r)} min · ${r.exercises.length} exercises</p>
       ${r.exercises.map(e=>`<div class="flex justify-between py-3 border-t" style="border-color:var(--line)"><span>${e.name}</span><span class="muted text-sm">${e.sets} × ${e.tracking==='timed'?e.durationSec+'s':e.reps+' reps'}</span></div>`).join('')}
       <button class="btn btn-primary w-full mt-4" data-start="${r.id}"><i data-lucide="play"></i>Begin workout</button>`
      :`<h2 class="text-xl font-bold">Rest day</h2><p class="muted text-sm mt-1">Nothing scheduled today. You can still run any routine.</p>`}
      <button class="btn btn-ghost w-full mt-3" id="any"><i data-lucide="list-plus"></i>Start any routine</button></section>
     <section class="glass p-4 mt-5"><div class="flex justify-between mb-2"><b>This week</b><span class="muted text-sm">${wk.filter(done).length} done</span></div>
      <div class="flex gap-1">${DAYS.map((d,i)=>{const rr=routine(S.schedule[d]);return `<button class="day ${i===t?'today':''}" data-day="${i}"><span class="muted">${LBL[i]}</span>
       <span class="dot ${done(wk[i])?'done':''}">${done(wk[i])?'<i data-lucide="check" width="16"></i>':''}</span><span class="text-[10px] muted truncate w-full text-center">${rr?rr.name+' · '+estMin(rr)+'m':'Rest'}</span></button>`}).join('')}</div></section></div>`;
  },
  workouts:()=>planner.workoutsView(),
  progress:()=>`<div class="enter"><h1 class="text-2xl font-bold mb-4">Progress</h1><div class="glass p-5"><p class="muted">Charts and PR history arrive in Step 4. Finish a workout to see data here.</p></div></div>`,
  profile:()=>`<div class="enter"><h1 class="text-2xl font-bold mb-4">Profile</h1><div class="glass p-5"><p class="muted text-sm">Mode</p>
    <b>${S.user?S.user.email||S.user.displayName:'Local mode (this device only)'}</b>
    <button class="btn btn-ghost w-full mt-4" id="acct">${S.user?'Sign out':'Sign in to sync'}</button></div>
    <p class="muted text-sm mt-4">Bodyweight log, streak target and backup export arrive in Step 5.</p></div>`
};
function render(){
  $('#view').innerHTML = views[S.tab]();
  document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.tab===S.tab));
  icons();
}
// ---------- events ----------
document.addEventListener('click',e=>{
  const b=e.target.closest('button'); if(!b) return;
  if(b.dataset.tab){S.tab=b.dataset.tab;render();scrollTo(0,0)}
  else if(b.dataset.start) startRoutine(b.dataset.start);
  else if(b.id==='any') modal(`<h3 class="text-lg font-bold mb-3">Start any routine</h3>${S.routines.map(r=>`<button class="btn btn-ghost w-full mb-2 justify-between" data-start="${r.id}"><span>${r.name}</span><span class="muted text-sm">~${estMin(r)} min</span></button>`).join('')}`);
  else if(b.dataset.day){ const i=+b.dataset.day, r=routine(S.schedule[DAYS[i]]);
    modal(`<h3 class="text-lg font-bold">${LBL[i]}</h3>${r?`<p class="muted mb-4">${r.name} · ~${estMin(r)} min</p><button class="btn btn-primary w-full mb-2" data-start="${r.id}">Launch</button>`:'<p class="muted mb-4">Rest day.</p>'}<button class="btn btn-ghost w-full" id="edit">Edit this day</button>`); }
  else if(b.id==='edit'){planner.sched()}
  else if(b.id==='acct') S.user ? signOutUser() : authScreen();
});
// ---------- auth ----------
function authScreen(){
  modal(`<h3 class="text-xl font-bold">Welcome to FitFlow</h3><p class="muted text-sm mb-4">Sign in to sync across devices, or train locally.</p>
   ${fb.configured?`<button class="btn btn-ghost w-full mb-3" id="g"><i data-lucide="log-in"></i>Continue with Google</button>
   <input id="em" type="email" placeholder="Email" class="mb-2"><input id="pw" type="password" placeholder="Password" class="mb-3">
   <div class="flex gap-2"><button class="btn btn-primary flex-1" id="si">Sign in</button><button class="btn btn-ghost flex-1" id="su">Create</button></div>`
   :`<p class="pill mb-3">Firebase not configured yet — add your config in firebase-config.js</p>`}
   <button class="btn btn-ghost w-full mt-3" id="local">Continue offline (local mode)</button><p id="err" class="text-sm mt-3" style="color:#f87171"></p>`);
  const go=fn=>async()=>{try{await fn();closeModal()}catch(e){$('#err').textContent=e.code||e.message}};
  $('#local').onclick=()=>{S.mode='local';LS.set('mode','local');closeModal()};
  if(fb.configured){ $('#g').onclick=async()=>{const g=$('#g');g.disabled=true;g.style.opacity=.5;g.textContent='Signing in…';try{await signInGoogle();closeModal()}catch(e){g.disabled=false;g.style.opacity=1;g.textContent='Continue with Google';$('#err').textContent=e.code||e.message}}; $('#si').onclick=go(()=>signInEmail($('#em').value,$('#pw').value)); $('#su').onclick=go(()=>signUpEmail($('#em').value,$('#pw').value)); }
}
// ---------- cloud sync (Firestore; queued offline by persistence) ----------
const COL={history:'history',routines:'routines',custom:'customExercises',cues:'cues'};
const docs=k=>k==='routines'?S.routines:k==='history'?S.history:k==='custom'?exdb.state.custom:Object.entries(exdb.state.cues).map(([id,text])=>({id,text}));
function save(k,list){ if(k==='routines'||k==='schedule'||k==='history')LS.set(k,S[k]); else exdb.persist();
  if(!S.user||!fb.db)return; const {doc,setDoc}=fb.m,b=`users/${S.user.uid}`;
  try{ if(k==='schedule')setDoc(doc(fb.db,b+'/schedule/main'),S.schedule); else (list||docs(k)).forEach(d=>setDoc(doc(fb.db,`${b}/${COL[k]}/${d.id}`),d)); }catch(e){console.warn(e)} }
function remove(id){ if(S.user&&fb.db){const {doc,deleteDoc}=fb.m; deleteDoc(doc(fb.db,`users/${S.user.uid}/routines/${id}`)).catch(console.warn)} }
let unsubs=[]; const seen={};
function listen(){ unsubs.forEach(f=>f()); unsubs=[]; const {collection,doc,onSnapshot}=fb.m,b=`users/${S.user.uid}`;
  const col=(k,name,apply)=>unsubs.push(onSnapshot(collection(fb.db,`${b}/${name}`),s=>{
    if(s.empty){ if(!s.metadata.fromCache){ seen[k]?apply([]):save(k) } } else apply(s.docs.map(d=>d.data()));
    if(!s.metadata.fromCache)seen[k]=1; if(!document.querySelector('#player'))render(); }));
  col('routines','routines',v=>{S.routines=v;LS.set('routines',v)});
  col('history','history',v=>{S.history=v.sort((x,y)=>y.endedAt-x.endedAt);LS.set('history',S.history)});
  col('custom','customExercises',v=>{exdb.state.custom=v;exdb.persist();exdb.reloadCustom()});
  col('cues','cues',v=>{exdb.state.cues=Object.fromEntries(v.map(d=>[d.id,d.text]));exdb.persist()});
  unsubs.push(onSnapshot(doc(fb.db,b+'/schedule/main'),s=>{ if(s.exists()){S.schedule=s.data();LS.set('schedule',S.schedule);render()} else if(!s.metadata.fromCache)save('schedule') })); }
planner.init({S,modal,closeModal,toast,render,icons,estMin,save,remove});
player.init({S,modal,closeModal,toast,render,icons,estMin,save});
// ---------- boot ----------
if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);
navigator.serviceWorker?.addEventListener('message',e=>{ if(e.data?.type==='notif-action') console.log('notif action',e.data.action); }); // TODO workout-player.js
render();
initFirebase().then(ok=>{ if(fb.redirectError)toast('Sign-in failed: '+fb.redirectError); onUser(u=>{ S.user=u; if(u){S.mode='cloud';LS.set('mode','cloud');listen()} if(!u){unsubs.forEach(f=>f());unsubs=[]} render(); if(!u&&!S.mode) authScreen(); }); if(!ok&&!S.mode) authScreen(); });
