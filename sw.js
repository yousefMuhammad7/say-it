// Say It service worker v2 — offline-first shell, smooth updates, content cache, push.
const C = 'sayit-v2';
const CORE = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './content/updates.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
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
  if (e.request.method !== 'GET') return;              // sync/admin go straight to network
  if (url.origin !== self.location.origin) return;     // translation etc.
  if (url.pathname.includes('/sync/') || url.pathname.includes('/admin/')) return;

  // App shell: network-first so a new version reaches the phone, cache offline.
  if (e.request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/')) {
    e.respondWith(fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put('./index.html', c)); }
      return r;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // Content feed: network-first, last good copy offline.
  if (url.pathname.includes('/content/')) {
    e.respondWith(fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put('./content/updates.json', c)); }
      return r;
    }).catch(() => caches.match('./content/updates.json')));
    return;
  }
  // Everything else (icons, manifest): stale-while-revalidate.
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => {
      if (r && r.ok) { const c = r.clone(); caches.open(C).then(x => x.put(e.request, c)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});

// Push: rich notification deep-linking to the exact review.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Say It', {
    body: d.body || 'Your words are waiting tonight.',
    icon: './icon-192.png', badge: './icon-192.png',
    tag: d.tag || 'sayit-review', renotify: false,
    data: { url: d.url || './#words' },
    actions: [{ action: 'open', title: 'Review now' }],
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) { if ('focus' in c) { c.navigate(target); return c.focus(); } }
    return clients.openWindow(target);
  }));
});
