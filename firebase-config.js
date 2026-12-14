/* =====================================================================
 SHARED SCHEMA CONTRACT — every file must follow these names exactly.
 All data lives under users/{uid}/... (rules allow only that uid).
 Local Mode mirrors the same keys in localStorage as "ff:<key>".

 users/{uid}/profile/main      {name, targetPerWeek:int, units:'kg', createdAt}
 users/{uid}/routines/{id}     {id, name, type, exercises:[{exId, name, muscle, tracking:'timed'|'bodyweight_reps'|'weighted_reps',
                                sets:int, reps:int, weight:kg, durationSec:int, restSec:int, cue:string}], updatedAt}
 users/{uid}/schedule/main     {mon..sun: routineId|null}               (recurring weekly TEMPLATE)
 users/{uid}/history/{id}      {id, date:'YYYY-MM-DD', routineId, routineName, startedAt, endedAt, actualSec, estSec,
                                exercises:[{exId, name, tracking, skipped:bool, note,
                                  sets:[{weight:kg, reps:int, durationSec:int}]}], prs:[{exId,type:'weight'|'reps'|'duration',value}]}
 users/{uid}/bodyweight/{date} {date:'YYYY-MM-DD', kg:number}
 users/{uid}/customExercises/{id} {id, name, muscle, equipment, tracking, cue}
 users/{uid}/cues/{exId}       {text:string}                            (1-line cue per exercise)
 users/{uid}/settings/main     {muteChime:bool, notify7am:bool, ntfyTopic:string}

 FIRESTORE RULES (paste in Firebase console > Firestore > Rules):
 rules_version = '2';
 service cloud.firestore { match /databases/{database}/documents {
   match /users/{userId}/{document=**} { allow read, write: if request.auth != null && request.auth.uid == userId; }
 }}
===================================================================== */

// PASTE YOUR firebaseConfig HERE (Firebase console > Project settings > Your apps > Web)
export const firebaseConfig = {
  apiKey: "AIzaSyCnxlqSmvcRyQ-ZkOOpc4o-1hnWR6PAdLE",
  authDomain: "fitflow-866dd.firebaseapp.com",
  projectId: "fitflow-866dd",
  storageBucket: "fitflow-866dd.firebasestorage.app",
  messagingSenderId: "521116009250",
  appId: "1:521116009250:web:a3741445d2a0b9c6629b7b"
};

const V = '10.12.2', B = `https://www.gstatic.com/firebasejs/${V}/`;
export const fb = { configured: !firebaseConfig.apiKey.startsWith('YOUR_'), auth: null, db: null, m: {} };

// Dynamic import so the app still boots offline / unconfigured (Local Mode).
export async function initFirebase() {
  if (!fb.configured) return false;
  try {
    const [app, au, fs] = await Promise.all([import(B+'firebase-app.js'), import(B+'firebase-auth.js'), import(B+'firebase-firestore.js')]);
    const a = app.initializeApp(firebaseConfig);
    fb.auth = au.getAuth(a); fb.db = fs.getFirestore(a); fb.m = { ...au, ...fs };
    try { await au.getRedirectResult(fb.auth); } catch (e) { fb.redirectError = e.code; }
    try { await fs.enableIndexedDbPersistence(fb.db); } catch (e) { console.warn('Persistence:', e.code); }
    return true;
  } catch (e) { console.warn('Firebase unavailable (offline?)', e); return false; }
}
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// Installed PWAs can't reliably use popups (auth/cancelled-popup-request) -> use redirect there.
export const signInGoogle = () => { const p = new fb.m.GoogleAuthProvider();
  return standalone() ? fb.m.signInWithRedirect(fb.auth, p) : fb.m.signInWithPopup(fb.auth, p); };
export const signInEmail = (e, p) => fb.m.signInWithEmailAndPassword(fb.auth, e, p);
export const signUpEmail = (e, p) => fb.m.createUserWithEmailAndPassword(fb.auth, e, p);
export const signOutUser = () => fb.m.signOut(fb.auth);
export const onUser = cb => fb.auth ? fb.m.onAuthStateChanged(fb.auth, cb) : cb(null);
