// The service worker. The browser runs it beside the page, and it sees every request the page makes.
// It keeps the site's files on the phone, so the site also opens without a connection. The match
// isn't one of them: the page saves that itself, in live/savedMatch.js.
//
// vite.config.js puts the release and its files in here at the end of a build. So this file changes
// with every release, and that's how the browser notices that there's a new one.

const { release, files } = __BUILD__;

// A server that hasn't answered by then is as good as gone.
const PATIENCE_MS = 3000;

self.addEventListener('install', (event) => {
  self.skipWaiting(); // or it would only start once every tab with the site is closed
  event.waitUntil(caches.open(release).then((cache) => cache.addAll(files)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(deleteOldReleases().then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  // The API's answers are never kept, because an old one would look like the truth.
  if (request.method !== 'GET' || origin !== self.location.origin || pathname.startsWith('/api/')) return;
  event.respondWith(request.mode === 'navigate' ? openPage(request) : openFile(request));
});

async function deleteOldReleases() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name !== release).map((name) => caches.delete(name)));
}

// The server's page first, so that everyone gets a new release right away. The one on the phone is for
// when the server can't be reached, or when it's the host that answers, because the server is down.
async function openPage(request) {
  try {
    const page = await fetch(request, { signal: AbortSignal.timeout(PATIENCE_MS) });
    if (page.status < 500) return page;
  } catch { /* no connection */ }
  return caches.match('/');
}

// The copy on the phone first. Scripts, styles and fonts have a hash of their content in their name, so
// that copy is never an old one. An icon can be, until the new release is on the phone.
async function openFile(request) {
  return (await caches.match(request)) ?? fetch(request);
}
