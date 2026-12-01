/** Service worker del editor y sus recursos sin conexión. */
const CACHE_NAME = 'editor-pwa-cache-v2';
const scope = new URL(self.registration.scope);
const previewBase = new URL('preview-sandboxed/', scope).pathname;
const indexPath = new URL('index.html', scope).pathname;

const localAssets = [
  './', 'index.html', 'manifest.json', 'favicon.svg', 'css/estilos.css', 'js/app.js',
  'js/utilidades/projectFiles.js', 'js/utilidades/db.js', 'js/utilidades/projects.js',
  'js/utilidades/fileTree.js', 'js/utilidades/runner.js', 'js/utilidades/backup.js',
  'js/utilidades/settings.js',
];
const externalAssets = [
  'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs/loader.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs/editor/editor.main.js',
  'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs/editor/editor.main.css',
  'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs/editor/editor.main.nls.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/es-module-shims@2.8.4/dist/es-module-shims.js',
  'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&family=JetBrains+Mono:ital,wght@0,300;0,400;0,500;1,300;1,400&display=swap',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(localAssets);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      await Promise.allSettled(externalAssets.map(url => cache.add(new Request(url, { signal: controller.signal }))));
    } finally {
      clearTimeout(timer);
    }
    await self.skipWaiting();
  })());
});

function isBackup(url) {
  return url.origin === scope.origin && /^\/api\/backup(?:\/|$)/.test(url.pathname);
}

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('editor-pwa-cache-') && name !== CACHE_NAME) {
        await caches.delete(name);
      } else if (name === CACHE_NAME) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          if (isBackup(new URL(request.url))) await cache.delete(request);
        }
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (isBackup(url) || request.method !== 'GET') return;

  // Los documentos importados sólo se ejecutan en el iframe aislado del editor.
  if (url.origin === scope.origin && url.pathname.startsWith(previewBase)) {
    event.respondWith(new Response('Abre esta vista previa desde el editor.', {
      status: 410,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Security-Policy': 'sandbox',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    }));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if ((response.ok || response.type === 'opaque') && request.cache !== 'no-store') {
        try { await cache.put(request, response.clone()); } catch { /* La red sigue disponible. */ }
      }
      return response;
    } catch (err) {
      const saved = await cache.match(request);
      if (saved) return saved;
      if (request.mode === 'navigate' && url.origin === scope.origin) {
        const index = await cache.match(indexPath);
        if (index) return index;
      }
      throw err;
    }
  })());
});
