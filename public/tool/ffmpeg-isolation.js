// GitHub Pages cannot set the isolation headers required by threaded WebAssembly.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!['document', 'worker'].includes(request.destination) || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(fetch(request).then((response) => {
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }));
});
