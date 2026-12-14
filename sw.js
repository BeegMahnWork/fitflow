const V = 'fitflow-v19', CORE = ['./','index.html','styles.css','app.js','firebase-config.js','manifest.json',
 'icons/icon.svg','icons/icon-192.png','icons/icon-512.png','icons/maskable-512.png','icons/apple-touch-icon.png',
 'data/exercises.json','exercises-db.js','planner.js','workout-player.js','analytics.js','settings.js','friends.js'];
const CDN = ['https://cdn.tailwindcss.com/3.4.17','https://cdn.jsdelivr.net/npm/lucide@0.469.0/dist/umd/lucide.min.js','https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(V);
  await Promise.allSettled(CORE.map(u => c.add(new Request(u, { cache: 'no-cache' }))));
  await Promise.allSettled(CDN.map(u => fetch(u, { mode: 'no-cors' }).then(r => c.put(u, r))));
  self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin !== location.origin) {
    if (CDN.includes(u.href)) {
      e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
        if (r && (r.ok || r.type === 'opaque')) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
        return r;
      })));
    }
    return;
  }
  const isAsset = /\/(icons|data)\//.test(u.pathname);
  if (isAsset) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(r => {
      if (r && r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
      return r;
    })));
    return;
  }
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r && r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
self.addEventListener('message', e => { if (e.data?.type === 'notify') self.registration.showNotification(e.data.title, e.data.opts || {}); });
self.addEventListener('notificationclick', e => {
  e.notification.close(); const act = e.action || 'open';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    cs.forEach(c => c.postMessage({ type: 'notif-action', action: act }));
    if (!cs.length) return clients.openWindow('./');
    if (act === 'open') return cs[0].focus();
  }));
});
const kv = (m, k, v) => new Promise((res, rej) => { const o = indexedDB.open('ff', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onerror = () => rej(o.error);
  o.onsuccess = () => { const s = o.result.transaction('kv', m).objectStore('kv'), r = m === 'readonly' ? s.get(k) : s.put(v, k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) } });
self.addEventListener('periodicsync', e => { if (e.tag !== 'morning-reminder') return; e.waitUntil((async () => {
  const rm = await kv('readonly', 'reminder'); if (!rm?.enabled) return;
  const n = new Date(), day = ['sun','mon','tue','wed','thu','fri','sat'][n.getDay()], today = new Date(n.getTime() - n.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const [hh, mm] = (rm.time || '07:00').split(':').map(Number);
  const target = (Number.isFinite(hh) ? hh : 7) * 60 + (Number.isFinite(mm) ? mm : 0);
  const nowMin = n.getHours() * 60 + n.getMinutes();
  const diff = (nowMin - target + 1440) % 1440;
  if (diff >= 240 || await kv('readonly', 'lastReminder') === today) return;
  const r = rm.days?.[day]; if (!r) return; await kv('readwrite', 'lastReminder', today);
  return self.registration.showNotification(`Today: ${r.name}`, { body: `~${r.min} min · ${r.n} exercises. Let's go!`, tag: 'morning', icon: 'icons/icon.svg' });
})()) });
