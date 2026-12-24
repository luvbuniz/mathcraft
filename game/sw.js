/* Stackadoo game service worker (scope /game/). It exists so the site-wide /sw.js (the old game) stops
   controlling the game pages: that worker copied every game download (about 230 MB) into its own cache.
   No fetch handler on purpose: requests go straight to the network / browser. The game files themselves are
   kept on the device by beta.js in Cache Storage ('stackadoo-game-<buildVersion>') and Unity's IndexedDB cache. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  try {   // remove game files the old worker stored in its caches (its own entries are left alone)
    for (const name of await caches.keys()) {
      if (/^stackadoo-(game|beta)-/.test(name)) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) if (new URL(req.url).pathname.startsWith('/game/')) await cache.delete(req);
    }
  } catch (e) {}
  await self.clients.claim();
})()));
