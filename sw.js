// Sheetly service worker: shows the daily "it is your turn" push and opens the app when tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = { title: 'Sheetly', body: 'عليك شيت النهارده', url: './' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (e) {
    if (event.data) data.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: './3-icon-192.png',
      badge: './3-icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      tag: 'sheetly-today',
      data: { url: data.url || './' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.indexOf('sheetly') !== -1) return c.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
