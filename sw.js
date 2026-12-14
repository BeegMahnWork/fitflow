const V = 'fitflow-v5', CORE = ['./','index.html','styles.css','app.js','firebase-config.js','manifest.json','icons/icon.svg','data/exercises.json',
 'exercises-db.js','planner.js','workout-player.js','analytics.js'];
const CDN = ['https://cdn.tailwindcss.com/3.4.17','https://cdn.jsdelivr.net/npm/lucide@0.469.0/dist/umd/lucide.min.js','https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js',
 ...['app','auth','firestore'].map(n => `https://www.gstatic.com/firebasejs/10.12.2/firebase-${n}.js`)];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(V);
  await Promise.allSettled(CORE.map(u => c.add(u)));                       // missing files (not built yet) are skipped
  await Promise.allSettled(CDN.map(u => fetch(u, {mode:'no-cors'}).then(r => c.put(u, r))));
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || /firestore\.googleapis|identitytoolkit|securetoken|googleapis\.com\/(?!css)/.test(u.href)) return; // let Firebase handle its own traffic
  e.respondWith(caches.match(e.request, {ignoreSearch:true}).then(hit => {
    const net = fetch(e.request).then(r => { if (r && (r.ok || r.type === 'opaque')) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return r; }).catch(() => hit);
    return hit || net;                                                      // cache-first, refresh in background
  }));
});
// Notification actions (Next/Skip wired fully in the workout-player step)
self.addEventListener('message', e => { if (e.data?.type === 'notify') self.registration.showNotification(e.data.title, e.data.opts || {}); });
self.addEventListener('notificationclick', e => {
  e.notification.close(); const act = e.action || 'open';
  e.waitUntil(clients.matchAll({type:'window', includeUncontrolled:true}).then(cs => {
    cs.forEach(c => c.postMessage({type:'notif-action', action: act}));
    if (!cs.length) return clients.openWindow('./');                      // app closed: reopen, state restores from localStorage
    if (act === 'open') return cs[0].focus();                              // Next/Skip stay in the background
  }));
});
