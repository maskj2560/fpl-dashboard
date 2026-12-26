// /sw.js får versjonene fra routes/pwa.js. Den eneste lagrede HTML-en er
// /offline. En vanlig side kan ha personlige data og en CSP-nonce for ett svar.
const CACHE = 'fpl-__ASSET_VERSION__';
const NEVER_CACHE = [/^\/api\//, /^\/kalender\.ics$/, /^\/health$/, /^\/sw\.js$/];
const SHELL = [
  '/style.css?v=__ASSET_VERSION__',
  '/app.js?v=__ASSET_VERSION__',
  '/fonts/archivo-var.woff2?v=__FONT_VERSION__',
];

function isAsset(url) {
  if (SHELL.includes(url.pathname + url.search)) return true;
  if (url.pathname === '/manifest.webmanifest' || /^\/img\/[\w-]+\.(svg|png)$/.test(url.pathname)) {
    return url.search === '?v=__ICON_VERSION__';
  }
  return /^\/img\/clubs\/\w+\.png$/.test(url.pathname) && url.search === '?v=__IMG_VERSION__';
}

function canStore(response) {
  // En annen serverversjon kan svare på samme sti under utrulling.
  return response.status === 200 && !response.redirected &&
    /\bimmutable\b/.test(response.headers.get('cache-control')) &&
    !/text\/html/i.test(response.headers.get('content-type'));
}

async function install() {
  // Ved første besøk kom CSS, JS og font før workeren fikk kontroll. Disse
  // trengs også da, bl.a. for at «Prøv igjen» skal åpne riktig adresse.
  const files = await Promise.all(['/offline', ...SHELL].map(async (path) => {
    const response = await fetch(path, { cache: path === '/offline' ? 'reload' : 'default' });
    if (path === '/offline' ? !response.ok || response.redirected : !canStore(response)) {
      throw new Error('Ikke klar for frakoblet bruk: ' + path);
    }
    return [path, response];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([path, response]) => cache.put(path, response)));
  await self.skipWaiting();
}

self.addEventListener('install', (event) => event.waitUntil(install()));

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('fpl-') && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function asset(event) {
  // Dersom nettleseren har stengt lageret siden installasjon, virker nettet fortsatt.
  const cache = await caches.open(CACHE).catch(() => null);
  if (!cache) return fetch(event.request);
  const hit = await cache.match(event.request).catch(() => null);
  if (hit) return hit;
  const response = await fetch(event.request);
  if (canStore(response)) event.waitUntil(cache.put(event.request, response.clone()).catch(() => {}));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER_CACHE.some((re) => re.test(url.pathname))) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline', { cacheName: CACHE }).then((hit) => hit || Response.error())),
    );
  } else if (isAsset(url)) {
    event.respondWith(asset(event));
  }
});
