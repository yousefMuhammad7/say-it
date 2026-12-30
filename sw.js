// Say It service worker v3 — offline shell, update popup flow, rich push.
// A new worker WAITS: the app shows an update popup and only then posts
// SKIP_WAITING, so an update never reloads him mid-exercise.
const C = 'sayit-v3';
const CORE = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './content/updates.json', './version.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(CORE)));
  // no skipWaiting here on purpose — see above
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/sync/') || url.pathname.includes('/admin/')
      || url.pathname.includes('/push/')) return;

  if (e.request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/')) {
    e.respondWith(fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put('./index.html', c)); }
      return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // Content feed + version: network-first, last good copy offline.
  if (url.pathname.includes('/content/') || url.pathname.endsWith('/version.json')) {
    e.respondWith(fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put(e.request, c)); }
      return r;
    }).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put(e.request, c)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

// Push: rich notification deep-linking to the exact place.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  const isReview = (d.url || '').includes('#review');
  e.waitUntil(self.registration.showNotification(d.title || 'Say It', {
    body: d.body || 'Your words are waiting tonight.',
    icon: './icon-192.png', badge: './icon-192.png',
    tag: d.tag || 'sayit', renotify: false,
    data: { url: d.url || './#today' },
    actions: [{ action: 'open', title: isReview ? 'Review now' : 'Open' }],
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) {
      if ('focus' in c) {
        c.postMessage({ type: 'deeplink', url: target });
        if (c.navigate) c.navigate(new URL(target, self.registration.scope).href).catch(() => {});
        return c.focus();
      }
    }
    return clients.openWindow(new URL(target, self.registration.scope).href);
  }));
});
