/**
 * sw.js — Service Worker para interceptar peticiones del previsualizador.
 *
 * Lee directamente de IndexedDB (CodeEditorDB v2) y responde con
 * el contenido vivo/guardado de los archivos con sus tipos MIME correctos.
 */

const DB_NAME    = 'CodeEditorDB';
const DB_VERSION = 4;

self.addEventListener('install', (e) => {
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

let _db = null;
let _openPromise = null;

/* ── Abre IndexedDB ─────────────────────────────────────────── */
function _openDB() {
  if (_db) return Promise.resolve(_db);
  if (_openPromise) return _openPromise;

  _openPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onsuccess = () => {
      _db = req.result;
      _db.onversionchange = () => {
        _db.close();
        _db = null;
        _openPromise = null;
        console.log('[SW] Conexión de DB cerrada debido a cambio de versión.');
      };
      resolve(_db);
    };
    req.onerror   = () => {
      _openPromise = null;
      reject(req.error);
    };
  });
  return _openPromise;
}

/* ── Recupera todas las entradas de un proyecto específico ───── */
function _getProjectEntries(projectId) {
  return _openDB().then(db => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('entries', 'readonly');
      const store = tx.objectStore('entries');
      const index = store.index('projectId');
      const req = index.getAll(projectId);
      
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  });
}

/* ── Construye el mapa de rutas relativas del proyecto ──────── */
function _buildPathMap(entries, projectId) {
  const idToEntry = new Map(entries.map(e => [e.id, e]));
  const rootId = 'root-' + projectId;

  function getFullPath(id) {
    if (!id || id === rootId) return '';
    const e = idToEntry.get(id);
    if (!e || e.parentId === null) return '';
    const parent = getFullPath(e.parentId);
    return parent ? `${parent}/${e.name}` : e.name;
  }

  const pathMap = new Map();
  for (const e of entries) {
    if (e.parentId !== null) {
      pathMap.set(getFullPath(e.id), e);
    }
  }
  return pathMap;
}

/* ── Convierte DataURL a Blob (para imágenes) ────────────────── */
function _dataURLtoBlob(dataurl) {
  const arr = dataurl.split(',');
  const mimeMatch = arr[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
}

/* ── Interceptador de peticiones Fetch ──────────────────────── */
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  if (url.pathname.startsWith('/preview-sandboxed/')) {
    e.respondWith(
      _handlePreviewRequest(url).catch(err => {
        console.error('[SW] Error procesando preview:', err);
        return new Response(`<html>body style="font-family:sans-serif;padding:24px;background:#1e1e1e;color:#ffb4ab"><h2>Error en Service Worker</h2><p>${err.message}</p></body></html>`, {
          status: 500,
          headers: { 'Content-Type': 'text/html' }
        });
      })
    );
  }
});

async function _handlePreviewRequest(url) {
  // Extraer "proyectoId/ruta/relativa.html"
  const path = url.pathname.slice('/preview-sandboxed/'.length);
  const firstSlash = path.indexOf('/');
  if (firstSlash === -1) {
    return new Response('Ruta de previsualización inválida', { status: 400 });
  }

  const projectId = path.slice(0, firstSlash);
  let relativePath = decodeURIComponent(path.slice(firstSlash + 1));

  // Si la ruta está vacía o apunta a un directorio, buscar index.html por defecto
  if (!relativePath || relativePath.endsWith('/')) {
    relativePath += 'index.html';
  }

  const entries = await _getProjectEntries(projectId);
  const pathMap = _buildPathMap(entries, projectId);
  const entry   = pathMap.get(relativePath);

  if (!entry || entry.type !== 'file') {
    return new Response(`
      <html>
        <head>
          <style>
            body { font-family: 'Segoe UI', system-ui, sans-serif; background: #0f0f11; color: #e3e3e3; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: #202024; border: 1px solid #2a2b2f; padding: 32px; border-radius: 16px; max-width: 420px; box-shadow: 0 8px 32px rgba(0,0,0,0.3); text-align: center; }
            h2 { color: #ffb4ab; margin-top: 0; font-weight: 500; }
            p { color: #c4c6c5; line-height: 1.5; font-size: 14px; }
            code { background: #18181b; padding: 2px 6px; border-radius: 4px; color: #a8c7fa; font-family: monospace; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>404 · Archivo no encontrado</h2>
            <p>El motor de ejecución no pudo localizar el archivo local <code>${relativePath}</code> en la base de datos de este proyecto.</p>
          </div>
        </body>
      </html>
    `, {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  // Detectar tipo de contenido por extensión
  const ext = entry.name.includes('.') ? entry.name.split('.').pop().toLowerCase() : '';
  const mimeMap = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    mjs: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    svg: 'image/svg+xml; charset=utf-8',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    xml: 'application/xml; charset=utf-8',
    txt: 'text/plain; charset=utf-8'
  };
  const contentType = mimeMap[ext] || 'text/plain; charset=utf-8';

  // Si es una imagen codificada como DataURL en la DB, convertir a Blob
  if (entry.content && entry.content.startsWith('data:')) {
    try {
      const blob = _dataURLtoBlob(entry.content);
      return new Response(blob, {
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        }
      });
    } catch (e) {
      console.error('[SW] Fallo al parsear DataURL para:', entry.name, e);
    }
  }

  // Responder con el contenido de texto plano normal
  return new Response(entry.content || '', {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    }
  });
}
