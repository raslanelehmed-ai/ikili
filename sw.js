// Uygulamanın kurulabilmesi için asgari service worker (önbellek yok: güncellemeler hemen gelir).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
