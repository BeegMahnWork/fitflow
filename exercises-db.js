// Loads free-exercise-db (bundled JSON -> CDN fallback), normalizes it, caches in IndexedDB.
const LOCAL='./data/exercises.json', CDN='https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/dist/exercises.json', IMG='https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/', VER=1;
export const MUSCLES=['Chest','Back','Shoulders','Biceps','Triceps','Legs','Core','Cardio'];
export const SUBS=['Barbell','Dumbbell','Cable','Machine','Kettlebell','Bands'];
export const TRACK={weighted_reps:'Weight × reps',bodyweight_reps:'Bodyweight reps',timed:'Timed hold'};
const COLOR={Chest:'#22d3ee',Back:'#8b5cf6',Shoulders:'#f59e0b',Biceps:'#34d399',Triceps:'#ec4899',Legs:'#60a5fa',Core:'#f87171',Cardio:'#facc15'};
const MAP={chest:'Chest',lats:'Back','middle back':'Back','lower back':'Back',traps:'Back',shoulders:'Shoulders',neck:'Shoulders',biceps:'Biceps',forearms:'Biceps',triceps:'Triceps',quadriceps:'Legs',hamstrings:'Legs',glutes:'Legs',calves:'Legs',abductors:'Legs',adductors:'Legs',abdominals:'Core'};
const SUBMAP={barbell:'Barbell','e-z curl bar':'Barbell',dumbbell:'Dumbbell',cable:'Cable',machine:'Machine',kettlebells:'Kettlebell',bands:'Bands'};
const TIMED=/plank|hold|wall sit|hang|isometric|stretch|l-sit|bridge|pose|superman/i;
const ls=(k,d)=>{try{return JSON.parse(localStorage.getItem('ff:'+k))??d}catch{return d}};
export const state={custom:ls('custom',[]),cues:ls('cues',{})};
export const persist=()=>{localStorage.setItem('ff:custom',JSON.stringify(state.custom));localStorage.setItem('ff:cues',JSON.stringify(state.cues))};
let base=null,all=[],byId=new Map();
const idb=(mode,fn)=>new Promise((res,rej)=>{const o=indexedDB.open('ff',1);o.onupgradeneeded=()=>o.result.createObjectStore('kv');o.onerror=()=>rej(o.error);o.onsuccess=()=>{const t=o.result.transaction('kv',mode),r=fn(t.objectStore('kv'));t.oncomplete=()=>res(r.result);t.onerror=()=>rej(t.error)}});
function norm(x){const eq=x.equipment||'body only',bw=eq==='body only',muscles=(x.primaryMuscles||[]).map(m=>MAP[m]).filter(Boolean);
 const muscle=x.category==='cardio'?'Cardio':muscles[0]||'Core';
 const tracking=x.category==='cardio'||x.category==='stretching'||TIMED.test(x.name)?'timed':bw?'bodyweight_reps':'weighted_reps';
 return{id:x.id,name:x.name,muscle,secondary:[...new Set([...(x.secondaryMuscles||[]),...(x.primaryMuscles||[]).slice(1)].map(m=>MAP[m]||m))],equip:bw?'bw':'gym',sub:SUBMAP[eq]||(bw?'':'Other'),tracking,mechanic:x.mechanic,steps:x.instructions||[],img:x.images?.[0]?IMG+x.images[0]:''}}
const rebuild=()=>{all=[...base,...state.custom];byId=new Map(all.map(e=>[e.id,e]))};
export async function loadExercises(){
 if(base) return all;
 try{const c=await idb('readonly',s=>s.get('ex'));if(c?.v===VER)base=c.d}catch{}
 if(!base){let raw;for(const u of [LOCAL,CDN]){try{const r=await fetch(u);if(r.ok){raw=await r.json();break}}catch{}}
  base=raw?raw.map(norm):[];if(base.length)try{await idb('readwrite',s=>s.put({v:VER,d:base},'ex'))}catch{}}
 rebuild();return all}
export const reloadCustom=()=>base&&rebuild();
export const getEx=id=>byId.get(id);
export const cueFor=id=>state.cues[id]||'';
export const setCue=(id,t)=>{state.cues[id]=t;persist()};
export function addCustom({name,muscle,equipment,tracking}){const bw=equipment==='Bodyweight';state.custom.push({id:'c-'+Date.now().toString(36),name,muscle,secondary:[],equip:bw?'bw':'gym',sub:bw?'':equipment,tracking,steps:[],img:'',custom:true});persist();rebuild()}
export function search({q='',m='',e='',s=''}){q=q.toLowerCase().trim();
 return all.filter(x=>(!m||x.muscle===m)&&(!e||x.equip===e)&&(!s||x.sub===s)&&(!q||x.name.toLowerCase().includes(q)||x.muscle.toLowerCase().includes(q)||x.secondary.some(t=>String(t).toLowerCase().includes(q)))).sort((a,b)=>a.name.localeCompare(b.name))}
// Thumbnail: dataset pose image, with a muscle-colored letter badge as offline/custom fallback.
export const thumb=(x,sz=48)=>{const c=COLOR[x?.muscle]||'#94a3b8';return `<div class="thumb" style="--c:${c};width:${sz}px;height:${sz}px"><span>${(x?.muscle||'?')[0]}</span>${x?.img?`<img loading="lazy" alt="" src="${x.img}" onerror="this.remove()">`:''}</div>`};
