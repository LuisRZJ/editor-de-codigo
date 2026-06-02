/**
 * runner.js — construye el srcdoc para la vista previa de archivos .html
 *
 * Estrategia:
 *  - Parsea el HTML con DOMParser.
 *  - <link rel="stylesheet" href="local.css">  → se inlinea como <style>.
 *  - <script src="local.js">                   → se inlinea como <script> sin src.
 *  - URLs externas (http/https/CDN)             → se dejan intactas para que el
 *    iframe las cargue directamente desde la red.
 *
 * Depende de: DB (db.js)
 * Expone:     Runner (objeto global)
 */
const Runner = (() => {

  /* ── Construye mapa rutaVirtual → entry ──────────────────── */
  async function _buildPathMap() {
    const activeProject = Projects.getActive();
    const all       = await DB.getAllByProject(activeProject.id);
    const idToEntry = new Map(all.map(e => [e.id, e]));

    function fullPath(id) {
      if (!id) return '';
      const e = idToEntry.get(id);
      if (!e || e.parentId === null) return ''; // raíz virtual → no contribuye al path
      const parent = fullPath(e.parentId);
      return parent ? `${parent}/${e.name}` : e.name;
    }

    const pathMap = new Map();
    for (const e of all) {
      if (e.parentId !== null) pathMap.set(fullPath(e.id), e); // excluir la raíz virtual
    }
    return { pathMap, fullPath };
  }

  /* ── Resuelve una referencia relativa desde la ruta del HTML ─ */
  function _resolve(basePath, ref) {
    if (!ref) return null;
    // URL absoluta o esquema especial → dejar intacta (CDN, data:, blob:)
    if (/^(https?:)?\/\//.test(ref) || /^(data|blob):/.test(ref)) return null;

    const baseDir = basePath.includes('/')
      ? basePath.slice(0, basePath.lastIndexOf('/'))
      : '';
    const raw   = baseDir ? `${baseDir}/${ref}` : ref;
    const parts = raw.split('/');
    const out   = [];
    for (const p of parts) {
      if (p === '..') out.pop();
      else if (p !== '.') out.push(p);
    }
    return out.join('/');
  }

  /**
   * Procesa el HTML de una entrada, inlineando recursos locales de IndexedDB.
   * Si un recurso está abierto en Monaco, usa su contenido vivo en lugar del de BD.
   * Las URLs externas (CDN) se conservan para que carguen desde la red.
   *
   * @param   {Object} entry   Entrada de tipo 'file' cuyo content es HTML.
   * @returns {Promise<string>} srcdoc listo para asignar a un <iframe>.
   */
  async function buildSrcdoc(entry) {
    const { pathMap, fullPath } = await _buildPathMap();
    const htmlPath = fullPath(entry.id);

    // Mapa de contenido vivo desde Monaco (id → currentValue)
    const liveContent = new Map();
    monaco.editor.getModels().forEach(model => {
      const uri = model.uri.toString(); // 'inmemory://<id>'
      const id  = uri.replace('inmemory://', '');
      liveContent.set(id, model.getValue());
    });

    function _getContent(found) {
      return liveContent.has(found.id) ? liveContent.get(found.id) : (found.content || '');
    }

    const parser = new DOMParser();
    const doc    = parser.parseFromString(entry.content || '', 'text/html');

    /* ── <link rel="stylesheet" href="..."> ─────────────────── */
    doc.querySelectorAll('link[rel="stylesheet"][href]').forEach(link => {
      const resolved = _resolve(htmlPath, link.getAttribute('href'));
      if (resolved === null) return;                  // CDN → intacto
      const found = pathMap.get(resolved);
      if (!found || found.type !== 'file') return;
      const style = doc.createElement('style');
      style.textContent = _getContent(found);
      link.replaceWith(style);
    });

    /* ── <script src="..."> ─────────────────────────────────── */
    doc.querySelectorAll('script[src]').forEach(script => {
      const resolved = _resolve(htmlPath, script.getAttribute('src'));
      if (resolved === null) return;                  // CDN → intacto
      const found = pathMap.get(resolved);
      if (!found || found.type !== 'file') return;
      const inlined = doc.createElement('script');
      // Conservar atributos útiles (type, defer, etc.) excepto src
      for (const { name, value } of script.attributes) {
        if (name !== 'src') inlined.setAttribute(name, value);
      }
      inlined.textContent = _getContent(found);
      script.replaceWith(inlined);
    });
    /* ── <img src="..."> ──────────────────────────────────────── */
    doc.querySelectorAll('img[src]').forEach(img => {
      const resolved = _resolve(htmlPath, img.getAttribute('src'));
      if (resolved === null) return;
      const found = pathMap.get(resolved);
      if (!found || found.type !== 'file' || !found.content) return;
      // Las imágenes se almacenan como data URLs — asignar directamente
      if (found.content.startsWith('data:') || found.content.startsWith('<svg')) {
        img.setAttribute('src', found.content.startsWith('<svg')
          ? `data:image/svg+xml,${encodeURIComponent(found.content)}`
          : found.content);
      }
    });

    // Inyectar script de fallback para interceptar clics en enlaces locales (navegación sin Service Worker)
    const interceptScript = doc.createElement('script');
    interceptScript.textContent = `
      (() => {
        document.addEventListener('click', (e) => {
          const anchor = e.target.closest('a');
          if (anchor && anchor.getAttribute('href')) {
            const href = anchor.getAttribute('href');
            // Ignorar enlaces absolutos, esquemas especiales o hashes locales
            if (/^(https?:)?\\/\\//.test(href) || href.startsWith('data:') || href.startsWith('blob:') || href.startsWith('#')) {
              return;
            }
            e.preventDefault();
            window.parent.postMessage({
              type: 'preview-navigate',
              href: href,
              sourceId: '${entry.id}'
            }, '*');
          }
        });
      })();
    `;
    if (doc.body) {
      doc.body.appendChild(interceptScript);
    } else {
      doc.documentElement.appendChild(interceptScript);
    }

    return `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`;
  }

  async function resolveRelativeEntry(sourceId, relativePath) {
    const { pathMap, fullPath } = await _buildPathMap();
    const sourcePath = fullPath(sourceId);
    const resolvedPath = _resolve(sourcePath, relativePath);
    if (resolvedPath === null) return null;
    return pathMap.get(resolvedPath) || null;
  }

  async function getPath(entryId) {
    const { fullPath } = await _buildPathMap();
    return fullPath(entryId);
  }

  return { buildSrcdoc, resolveRelativeEntry, getPath };
})();
