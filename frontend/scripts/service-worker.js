// The build injects a content version and the exact list of public files.
const prefix = "krikbuzz-shell-";
const cacheName = prefix + VERSION;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(FILES.map(path => new Request(path, { cache: "reload" })))));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function navigate(request) {
  // Keep online visits fresh. Fall back to the matching compiled HTML on network failure.
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(4000) });
    if (response.status < 500) return response;
  } catch { /* offline */ }
  const cache = await caches.open(cacheName);
  return await cache.match("/offline.html") ||
    new Response("Open Krikbuzz online once to save the scorecard.", { status: 503 });
}

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      request.headers.has("Authorization")) return;
  if (request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname)) {
    event.respondWith(navigate(request));
  } else if (FILES.includes(url.pathname) && !url.search) {
    // Vite varies responses by Origin. These fixed, same-origin public files
    // have identical contents for a preload and a module or stylesheet request.
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(url.pathname, { ignoreVary: true }) || fetch(request)));
  }
});

self.addEventListener("push", event => {
  let data;
  try { data = event.data?.json(); } catch { return; }
  if (data?.type !== "wicket" || !Number.isSafeInteger(data.seq) ||
      typeof data.title !== "string" || typeof data.body !== "string") return;
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: "/icon-192.png",
    tag: "krikbuzz-wicket-" + data.matchId + "-" + data.seq,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const home = new URL("/", self.location.origin);
    const match = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === home.origin && ["/", "/index.html"].includes(url.pathname);
    });
    if (match) return match.focus();
    return self.clients.openWindow(home.href);
  })());
});
