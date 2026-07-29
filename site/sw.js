const CACHE = 'breath-forest-v25';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './ai/contracts.mjs', './ai/device-registry.mjs', './ai/conversation-runtime.mjs', './ai/deepseek-adapter.mjs', './ai/config.mjs', './ai/dqn-adapter.mjs', './ai/rule-engine.mjs', './ai/automation-engine.mjs', './data/replay-110.json', './manifest.webmanifest', './icons/luna-192.png', './icons/luna-512.png', './icons/luna-apple.png', './assets/luna-hero.webp', './assets/luna-home-scene.webp', './assets/luna-overlay.webp', './assets/luna-overlay-tight.webp', './assets/breath-forest-living-room.webp', './assets/device-fresh.webp', './assets/device-purifier.webp', './assets/device-humidifier.webp', './assets/device-window.webp', './assets/device-hood.webp', './assets/device-fan.webp'];
self.addEventListener('install', event => event.waitUntil(
  caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())
));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const coreSuffixes = [
    '/index.html',
    '/styles.css',
    '/app.js',
    '/manifest.webmanifest',
    '/ai/contracts.mjs',
    '/ai/device-registry.mjs',
    '/ai/conversation-runtime.mjs',
    '/ai/deepseek-adapter.mjs',
    '/ai/config.mjs',
    '/ai/dqn-adapter.mjs',
    '/ai/rule-engine.mjs',
    '/ai/automation-engine.mjs',
    '/data/replay-110.json'
  ];
  const isCoreAsset = url.origin === self.location.origin &&
    (url.pathname.endsWith('/') || coreSuffixes.some(suffix => url.pathname.endsWith(suffix)));
  if (isCoreAsset) {
    event.respondWith(fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE).then(cache => cache.put(event.request, copy));
      return response;
    }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html'))));
    return;
  }
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
    const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); return response;
  }).catch(() => caches.match('./index.html'))));
});
