/* Family board: works offline. The page and its own files come from the network first (so updates show up),
   falling back to the saved copy; the Firebase and font libraries are kept once downloaded. Family data is
   never cached here: it goes straight to Firebase. */
const C = 'fo-v40';
const CORE = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin) {
    e.respondWith(fetch(r).then(res => { const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)); return res; })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(x => x || caches.match('./index.html'))));
    return;
  }
  if (/^https:\/\/(www\.gstatic\.com\/firebasejs\/|fonts\.googleapis\.com\/|fonts\.gstatic\.com\/)/.test(r.url)) {
    e.respondWith(caches.match(r).then(x => x || fetch(r).then(res => { const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)); return res; })));
  }
});

/* Phone notifications, sent by the scheduled job (push/send.mjs) even when the board is closed. Every message shows a
   notification, also while the board is open: an iPhone cancels the sign-up after a few messages that show nothing.
   That is why the Firebase messaging library isn't used here, because it stays silent while the board is open. */
self.addEventListener('push', e => {
  let m = {}; try { m = e.data.json(); } catch (x) {}
  const d = Object.assign({}, m.notification, m.data);
  e.waitUntil(self.registration.showNotification(d.title || 'Family board', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || 'board', renotify: true, lang: d.lang || 'en', dir: d.lang === 'ar' ? 'rtl' : 'auto' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if (c.url.startsWith(self.registration.scope) && 'focus' in c) return c.focus();
    return self.clients.openWindow(self.registration.scope);
  }));
});
