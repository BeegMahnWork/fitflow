import { loadExercises, search, getEx, addCustom, cueFor, setCue, thumb, MUSCLES, SUBS, TRACK } from './exercises-db.js';
const DAYS=['mon','tue','wed','thu','fri','sat','sun'],LBL=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
let C,draft,pk={q:'',m:'',e:'',s:'',mode:'add',limit:60};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tx=(name,muscle,tracking,sets,reps,weight,restSec,durationSec=0)=>({exId:name.toLowerCase().replace(/\W+/g,'-'),name,muscle,tracking,sets,reps,weight,restSec,durationSec,warmup:0,linkNext:false,cue:''});
const TEMPLATES=[
 {name:'Push Day',type:'Strength',exercises:[tx('Bench Press','Chest','weighted_reps',4,8,60,150),tx('Incline Dumbbell Press','Chest','weighted_reps',3,10,20,120),tx('Dumbbell Shoulder Press','Shoulders','weighted_reps',3,10,15,90),tx('Lateral Raises','Shoulders','weighted_reps',3,15,8,60),tx('Tricep Pushdowns','Arms','weighted_reps',3,12,20,60)]},
 {name:'Pull Day',type:'Strength',exercises:[tx('Deadlift','Back','weighted_reps',3,5,100,180),tx('Pull-Ups','Back','bodyweight_reps',3,8,0,120),tx('Barbell Rows','Back','weighted_reps',3,10,50,120),tx('Face Pulls','Shoulders','weighted_reps',3,15,15,60),tx('Dumbbell Bicep Curls','Arms','weighted_reps',3,12,12,60)]},
 {name:'Leg Day',type:'Strength',exercises:[tx('Barbell Squats','Legs','weighted_reps',4,8,70,180),tx('Romanian Deadlift','Legs','weighted_reps',3,10,60,120),tx('Leg Press','Legs','weighted_reps',3,12,100,90),tx('Leg Curls','Legs','weighted_reps',3,12,30,60),tx('Standing Calf Raises','Legs','weighted_reps',4,15,40,60)]},
 {name:'Upper Body',type:'Strength',exercises:[tx('Bench Press','Chest','weighted_reps',4,8,60,150),tx('Barbell Rows','Back','weighted_reps',4,8,50,120),tx('Overhead Press','Shoulders','weighted_reps',3,10,35,120),tx('Lat Pulldowns','Back','weighted_reps',3,10,45,90),tx('Lateral Raises','Shoulders','weighted_reps',3,15,8,60)]},
 {name:'Full Body',type:'Strength',exercises:[tx('Barbell Squats','Legs','weighted_reps',3,8,60,150),tx('Bench Press','Chest','weighted_reps',3,8,50,150),tx('Barbell Rows','Back','weighted_reps',3,10,45,120),tx('Dumbbell Shoulder Press','Shoulders','weighted_reps',3,10,14,90),tx('Plank','Core','timed',3,0,0,45,45)]}
];

export const init=ctx=>{C=ctx;document.addEventListener('click',click);document.addEventListener('input',input);document.addEventListener('change',e=>{if(e.target.id==='pcue')C.save('cues')});loadExercises()};
export const workoutsView=()=>`<div class="enter"><div class="flex justify-between items-center mb-4"><h1 class="text-2xl font-bold">Workouts</h1><button class="btn btn-primary" style="min-height:44px" data-pl="new"><i data-lucide="plus"></i>New</button></div>
<div class="flex gap-2 mb-4"><button class="btn btn-ghost flex-1" style="padding:0 10px;font-size:13px" data-pl="sched">Schedule</button><button class="btn btn-ghost flex-1" style="padding:0 10px;font-size:13px" data-pl="tpl">Templates</button><button class="btn btn-ghost flex-1" style="padding:0 10px;font-size:13px" data-pl="lib">Library</button></div>
${C.S.routines.length?C.S.routines.map(r=>`<div class="glass p-4 mb-3"><div class="flex justify-between items-start gap-2"><div class="min-w-0"><b>${esc(r.name)}</b><p class="muted text-sm">${esc(r.type)} · ~${C.estMin(r)} min · ${r.exercises.length} exercises</p></div>${r.shared?`<span class="pill shrink-0" style="color:var(--cyan);background:rgba(34,211,238,.12)"><i data-lucide="share-2" width="12" height="12"></i>Shared</span>`:''}</div>
<div class="flex gap-2 mt-3"><button class="btn btn-primary flex-1" style="min-height:44px" data-start="${r.id}">Start</button><button class="btn btn-ghost" style="min-height:44px" data-pl="edit" data-id="${r.id}">Edit</button><button class="btn btn-ghost" style="min-height:44px" data-share="${r.id}" aria-label="Share routine"><i data-lucide="share-2"></i></button><button class="btn btn-ghost" style="min-height:44px" data-pl="del" data-id="${r.id}">Delete</button></div></div>`).join(''):'<div class="glass p-5 muted">No routines yet. Tap New or Templates to start.</div>'}</div>`;

function click(e){const b=e.target.closest('[data-pl]');if(!b)return;const i=+b.dataset.i,id=b.dataset.id,v=b.dataset.v;
({new:()=>{draft={name:'',type:'Strength',exercises:[]};builder()},
 edit:()=>{draft=structuredClone(C.S.routines.find(r=>r.id===id));builder()},
 del:()=>{if(!confirm('Delete this routine?'))return;C.S.routines=C.S.routines.filter(r=>r.id!==id);for(const d of DAYS)if(C.S.schedule[d]===id)C.S.schedule[d]=null;C.save('routines');C.save('schedule');C.remove(id);C.render()},
 tpl:templatesModal,addtpl:()=>addTemplate(i),
 mclose:()=>C.closeModal(),sched,lib:()=>picker('lib'),add:()=>picker('add'),back:()=>builder(),libback:()=>drawPicker(),
 close:()=>{C.closeModal();C.render()},
 link:()=>{const x=draft.exercises[i];x.linkNext=!x.linkNext;builder()},up:()=>mv(i,-1),down:()=>mv(i,1),rm:()=>{draft.exercises.splice(i,1);builder()},save,
 pick:()=>pick(id),chipm:()=>{pk.m=pk.m===v?'':v;refilter()},chipe:()=>{pk.e=v;pk.s='';refilter()},chips:()=>{pk.s=pk.s===v?'':v;refilter()},more:()=>{pk.limit+=60;drawList()},
 custom:customForm,savecustom:()=>{const n=document.getElementById('cn').value.trim();if(!n)return;addCustom({name:n,muscle:cm.value,equipment:ce.value,tracking:ct.value});C.save('custom');drawPicker()}
})[b.dataset.pl]?.()}

function input(e){const t=e.target;
 if(t.id==='pq'){pk.q=t.value;return refilter(1)}
 if(t.dataset.sd!==undefined){C.S.schedule[t.dataset.sd]=t.value||null;C.save('schedule');C.render();return}
 if(t.dataset.d&&draft){draft[t.dataset.d]=t.value;return}
 if(t.dataset.f&&draft){const idx=+t.dataset.i,x=draft.exercises[idx],f=t.dataset.f;
  if(f==='durMin'||f==='durSec'){
    const mEl=document.querySelector(`[data-i="${idx}"][data-f="durMin"]`),sEl=document.querySelector(`[data-i="${idx}"][data-f="durSec"]`);
    x.durationSec=Math.max(0,Math.floor(+mEl?.value||0))*60+Math.max(0,Math.floor(+sEl?.value||0));
  } else {
    x[f]=t.type==='number'?+t.value:t.value;
  }
  if(f==='cue')setCue(x.exId,t.value);
  if(t.tagName==='SELECT'){if(t.value==='timed'&&!x.durationSec)x.durationSec=45;builder()}else{const el=document.getElementById('est');if(el)el.textContent='~'+C.estMin(draft)+' min'}return}
 if(t.id==='pcue')setCue(t.dataset.id,t.value)}

// ---------- starter templates ----------
function templatesModal(){
 C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">Starter templates</h3><button class="btn btn-ghost" style="min-height:40px" data-pl="mclose">Close</button></div>
 <p class="muted text-sm mb-3">Add a ready-made routine, then customize weights and sets anytime.</p>
 ${TEMPLATES.map((t,i)=>`<div class="glass p-3 mb-2"><div class="flex justify-between items-center gap-2"><div class="min-w-0"><b>${esc(t.name)}</b><p class="muted text-xs">${esc(t.type)} · ~${C.estMin(t)} min · ${t.exercises.length} exercises</p></div><button class="btn btn-primary shrink-0" style="min-height:40px;padding:0 14px" data-pl="addtpl" data-i="${i}">Add</button></div>
 <p class="muted text-xs mt-2 truncate">${t.exercises.map(x=>esc(x.name)).join(' · ')}</p></div>`).join('')}`);
}
function addTemplate(i){
 const t=TEMPLATES[i];if(!t)return;
 const r={...structuredClone(t),id:'r'+Date.now().toString(36),updatedAt:Date.now()};
 C.S.routines.push(r);C.save('routines',[r]);C.closeModal();C.render();C.toast(`Added "${r.name}"`);
}

// ---------- routine builder ----------
const num=(i,f,l,v,max)=>`<label class="text-[11px] muted">${l}<input type="number" inputmode="${f==='weight'?'decimal':'numeric'}" min="0"${max!=null?` max="${max}"`:''} step="${f==='weight'?'any':'1'}" data-i="${i}" data-f="${f}" value="${v??0}" style="padding:0 8px;min-height:44px"></label>`;
function builder(){const st=document.querySelector('.sheet')?.scrollTop||0;
 C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">${draft.id?'Edit':'New'} routine</h3><span class="flex items-center gap-2">${draft.id?`<button class="chip" style="min-height:34px" data-share="${draft.id}"><i data-lucide="share-2" width="14" height="14"></i> Share</button>`:''}<span class="pill" id="est">~${C.estMin(draft)} min</span></span></div>
 <input data-d="name" placeholder="Routine name (e.g. Push Day)" value="${esc(draft.name)}" class="mb-2" maxlength="40"><input data-d="type" placeholder="Type (Strength, Core, Cardio…)" value="${esc(draft.type)}" class="mb-4" maxlength="20">
 ${draft.exercises.map((x,i)=>{const dMin=Math.floor((x.durationSec||0)/60),dSec=(x.durationSec||0)%60;
  return `<div class="glass p-3 mb-3" ${x.linkNext||draft.exercises[i-1]?.linkNext?'style="border-left:3px solid var(--violet)"':''}><div class="flex items-center gap-3">${thumb(getEx(x.exId)||{muscle:x.muscle})}<div class="flex-1 min-w-0"><b class="block truncate">${esc(x.name)}</b>
 <select data-i="${i}" data-f="tracking" class="mt-1">${Object.entries(TRACK).map(([k,l])=>`<option value="${k}" ${k===x.tracking?'selected':''}>${l}</option>`).join('')}</select></div>
 <div class="flex flex-col"><button data-pl="up" data-i="${i}" class="px-2">▲</button><button data-pl="down" data-i="${i}" class="px-2">▼</button></div><button data-pl="rm" data-i="${i}" class="px-2 text-lg">✕</button></div>
 <div class="grid grid-cols-3 gap-2 mt-3">${num(i,'sets','Sets',x.sets)}${x.tracking==='timed'?num(i,'durMin','Min',dMin)+num(i,'durSec','Sec',dSec,59):num(i,'reps','Reps',x.reps)}${x.tracking==='weighted_reps'?num(i,'weight','kg',x.weight):''}${num(i,'restSec','Rest (s)',x.restSec)}${x.tracking!=='timed'?num(i,'warmup','Warm-up sets',x.warmup||0):''}</div>
 <input data-i="${i}" data-f="cue" placeholder="1-line cue (e.g. bench notch 3)" value="${esc(x.cue)}" maxlength="80" class="mt-2">${i<draft.exercises.length-1&&x.tracking!=='timed'&&draft.exercises[i+1].tracking!=='timed'?`<button class="chip mt-2 ${x.linkNext?'on':''}" data-pl="link" data-i="${i}">🔗 Superset with next</button>`:''}</div>`}).join('')}
 <button class="btn btn-ghost w-full mb-3" data-pl="add"><i data-lucide="plus"></i>Add exercise</button>
 <div class="flex gap-2"><button class="btn btn-ghost flex-1" data-pl="close">Cancel</button><button class="btn btn-primary flex-1" data-pl="save">Save routine</button></div>`);
 document.querySelector('.sheet').scrollTop=st}
function mv(i,d){const a=draft.exercises,j=i+d;if(j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];builder()}
function save(){if(!draft.name.trim()||!draft.exercises.length)return C.toast('Add a name and at least one exercise');
 draft.name=draft.name.trim();draft.exercises[draft.exercises.length-1].linkNext=false;draft.updatedAt=Date.now();
 if(!draft.id){draft.id='r'+Date.now().toString(36);C.S.routines.push(draft)}else C.S.routines=C.S.routines.map(r=>r.id===draft.id?draft:r);
 C.save('routines');C.save('cues');C.closeModal();C.render();C.toast('Routine saved')}

// ---------- exercise picker / library ----------
const chip=(a,v,l,on)=>`<button class="chip ${on?'on':''}" data-pl="${a}" data-v="${v}">${l}</button>`;
export async function pickFor(muscle,cb){await loadExercises();pk={q:'',m:muscle,e:'',s:'',mode:'swap',cb,limit:60};drawPicker()}
async function picker(mode){await loadExercises();pk={q:'',m:'',e:'',s:'',mode,limit:60};drawPicker()}
const pf=()=>`<div class="row mb-2">${MUSCLES.map(m=>chip('chipm',m,m,pk.m===m)).join('')}</div>
 <div class="row mb-2">${chip('chipe','','Any',!pk.e)}${chip('chipe','bw','No equipment',pk.e==='bw')}${chip('chipe','gym','Gym equipment',pk.e==='gym')}</div>
 ${pk.e==='gym'?`<div class="row mb-2">${SUBS.map(s=>chip('chips',s,s,pk.s===s)).join('')}</div>`:''}`;
function refilter(keepFilters){pk.limit=60;if(!keepFilters){const f=document.getElementById('pfilters');if(f)f.innerHTML=pf()}drawList();const l=document.getElementById('plist');if(l)l.scrollTop=0}
function drawPicker(){const lib=pk.mode==='lib';pk.limit=pk.limit||60;
 C.modal(`<div class="flex justify-between items-center mb-3"><h3 class="text-lg font-bold">${lib?'Exercise library':pk.mode==='swap'?'Swap exercise':'Add exercise'}</h3><button class="btn btn-ghost" style="min-height:40px" data-pl="${pk.mode==='add'?'back':lib?'close':'mclose'}">${pk.mode==='add'?'Back':lib?'Close':'Cancel'}</button></div>
 <input id="pq" placeholder="Search name or muscle" value="${esc(pk.q)}" class="mb-3">
 <div id="pfilters">${pf()}</div>
 <div id="plist"></div><button class="btn btn-ghost w-full mt-3" data-pl="custom">+ Custom exercise</button>`);
 document.querySelector('.sheet')?.classList.add('picker');drawList()}
function drawList(){const r=search(pk),el=document.getElementById('plist');if(!el)return;const n=Math.min(pk.limit,r.length);
 el.innerHTML=`<p class="muted text-xs mb-2">${r.length} exercises</p>`+(r.slice(0,n).map(x=>`<button data-pl="pick" data-id="${x.id}" class="w-full flex items-center gap-3 py-2 text-left">${thumb(x)}<div class="flex-1 min-w-0"><b class="block truncate">${esc(x.name)}</b><span class="muted text-xs">${x.muscle} · ${x.equip==='bw'?'Bodyweight':x.sub||'Gym'}</span></div><span class="pill">${x.tracking==='timed'?'timed':x.tracking==='weighted_reps'?'weighted':'reps'}</span></button>`).join('')||'<p class="muted py-4">No matches. Try a custom exercise.</p>')+(r.length>n?`<button class="btn btn-ghost w-full mt-2" data-pl="more">Show more (showing ${n} of ${r.length})</button>`:'')}
function pick(id){const x=getEx(id);if(!x)return;if(pk.mode==='swap'){C.closeModal();return pk.cb(x)}
 if(pk.mode==='add'){draft.exercises.push({exId:x.id,name:x.name,muscle:x.muscle,tracking:x.tracking,sets:3,reps:10,weight:0,warmup:0,linkNext:false,durationSec:x.tracking==='timed'?45:0,restSec:x.mechanic==='compound'?120:60,cue:cueFor(x.id)});return builder()}
 C.modal(`<button class="btn btn-ghost mb-3" style="min-height:40px" data-pl="libback">Back</button><div class="flex items-center gap-3 mb-3">${thumb(x,72)}<div><h3 class="text-lg font-bold">${esc(x.name)}</h3><p class="muted text-sm">${x.muscle}${x.secondary.length?' + '+x.secondary.slice(0,2).join(', '):''} · ${TRACK[x.tracking]}</p></div></div>
 <input id="pcue" data-id="${x.id}" placeholder="Your 1-line cue" value="${esc(cueFor(x.id))}" maxlength="80" class="mb-3"><ol class="text-sm muted list-decimal pl-5 space-y-1">${x.steps.slice(0,4).map(s=>`<li>${esc(s)}</li>`).join('')}</ol>`)}
function customForm(){const o=a=>a.map(v=>`<option>${v}</option>`).join('');
 C.modal(`<h3 class="text-lg font-bold mb-3">Custom exercise</h3><input id="cn" placeholder="Name" class="mb-2" maxlength="50"><select id="cm" class="mb-2">${o(MUSCLES)}</select><select id="ce" class="mb-2">${o(['Bodyweight',...SUBS,'Other'])}</select>
 <select id="ct" class="mb-4">${Object.entries(TRACK).map(([k,l])=>`<option value="${k}">${l}</option>`).join('')}</select>
 <div class="flex gap-2"><button class="btn btn-ghost flex-1" data-pl="libback">Cancel</button><button class="btn btn-primary flex-1" data-pl="savecustom">Save</button></div>`)}

// ---------- weekly schedule template ----------
export function sched(){const opts=cur=>`<option value="">Rest</option>`+C.S.routines.map(r=>`<option value="${r.id}" ${r.id===cur?'selected':''}>${esc(r.name)} · ${C.estMin(r)}m</option>`).join('');
 C.modal(`<h3 class="text-lg font-bold">Weekly schedule</h3><p class="muted text-sm mb-4">Your recurring template. Running a routine on a different day never changes it.</p>
 ${DAYS.map((d,i)=>`<label class="flex items-center gap-3 mb-3"><span class="w-12 font-semibold">${LBL[i]}</span><select data-sd="${d}" class="flex-1">${opts(C.S.schedule[d])}</select></label>`).join('')}
 <button class="btn btn-primary w-full mt-2" data-pl="close">Done</button>`)}
