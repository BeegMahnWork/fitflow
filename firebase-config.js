/* =====================================================================
 SHARED SCHEMA CONTRACT — every file must follow these names exactly.
 All data lives under users/{uid}/... (rules allow only that uid).
 Local Mode mirrors the same keys in localStorage as "ff:<key>".
===================================================================== */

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

export async function initFirebase() {
  if (!fb.configured) return false;
  try {
    const [app, au, fs] = await Promise.all([
      import(B + 'firebase-app.js'),
      import(B + 'firebase-auth.js'),
      import(B + 'firebase-firestore.js')
    ]);
    const a = app.initializeApp(firebaseConfig);
    fb.auth = au.getAuth(a);
    fb.db = fs.getFirestore(a);
    fb.m = { ...au, ...fs };
    await au.setPersistence(fb.auth, au.browserLocalPersistence).catch(() => {});
    try { await fs.enableIndexedDbPersistence(fb.db); } catch (e) { console.warn('Persistence:', e.code); }
    return true;
  } catch (e) {
    console.warn('Firebase unavailable (offline?)', e);
    return false;
  }
}

export const signInGoogle = () => {
  if (!fb.auth) return Promise.reject(new Error('Firebase is still loading — wait a moment and try again.'));
  const p = new fb.m.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return fb.m.signInWithPopup(fb.auth, p);
};

export const signInEmail = (e, p) => {
  if (!fb.auth) return Promise.reject(new Error('Firebase is still loading — wait a moment and try again.'));
  return fb.m.signInWithEmailAndPassword(fb.auth, e.trim(), p);
};

export const signUpEmail = (e, p) => {
  if (!fb.auth) return Promise.reject(new Error('Firebase is still loading — wait a moment and try again.'));
  return fb.m.createUserWithEmailAndPassword(fb.auth, e.trim(), p);
};

export const resetPassword = (e) => {
  if (!fb.auth) return Promise.reject(new Error('Firebase is still loading — wait a moment and try again.'));
  const returnUrl = window.location.origin + window.location.pathname;
  return fb.m.sendPasswordResetEmail(fb.auth, e.trim(), { url: returnUrl, handleCodeInApp: false });
};

export const signOutUser = () => fb.m.signOut(fb.auth);
export const onUser = cb => fb.auth ? fb.m.onAuthStateChanged(fb.auth, cb) : cb(null);