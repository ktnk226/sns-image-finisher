const scope = self.registration.scope;
const cachePrefix = 'sns-image-finisher:' + scope + ':';
const cacheName = cachePrefix + 'v1';
const indexUrl = new URL('./index.html', scope).href;
const shellUrls = [
  './index.html',
  './styles.css',
  './app.js',
  './image-processing.js',
  './zip.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
].map(path => new URL(path, scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(shellUrls.map(url => new Request(url, { cache: 'reload' })))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  url.hash = '';
  const isAppPage = event.request.mode === 'navigate' && (url.href === scope || url.href === indexUrl);
  const cachedUrl = isAppPage ? indexUrl : url.href;
  if (!shellUrls.includes(cachedUrl)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(cachedUrl) || fetch(event.request);
  })());
});
