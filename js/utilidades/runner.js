/** Construye la vista previa a partir de un solo proyecto guardado. */
const Runner = (() => {
  const documentTypes = new Set(['html', 'htm', 'svg']);
  const virtualOrigin = 'https://preview.invalid';
  const moduleShims = 'https://cdn.jsdelivr.net/npm/es-module-shims@2.8.4/dist/es-module-shims.js';
  let moduleLoader;

  function isDocument(entry) {
    return entry?.type === 'file' && !ProjectFiles.binary(entry) && documentTypes.has(ProjectFiles.extension(entry.name));
  }

  function virtualURL(path) {
    return virtualOrigin + '/' + path.split('/').map(encodeURIComponent).join('/');
  }

  function resolve(path, href) {
    if (typeof href !== 'string' || !href.trim() || href.length > 4096 ||
        /^(?:[\w+.-]+:|\/\/|#)|\\/.test(href.trim())) return null;
    try {
      const url = new URL(href, virtualURL(path));
      if (url.origin !== virtualOrigin) return null;
      const parts = url.pathname.slice(1).split('/');
      if (parts.at(-1) === '') parts[parts.length - 1] = 'index.html';
      const decoded = parts.map(decodeURIComponent);
      return decoded.every(ProjectFiles.validName) ? decoded.join('/') : null;
    } catch {
      return null;
    }
  }

  function resourceURL(entry, project, stack = new Set()) {
    const binary = ProjectFiles.binary(entry);
    const mime = ProjectFiles.mimeType(entry, binary);
    if (binary) return 'data:' + mime + ';base64,' + binary.base64;

    let content = entry.content || '';
    if (mime === 'text/css') {
      const path = project.pathById.get(entry.id);
      if (stack.has(path)) return 'data:text/css,';
      stack.add(path);
      content = rewriteCss(content, project, path, stack);
      stack.delete(path);
    }
    return 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(content);
  }

  function localFile(project, path, ref) {
    const entry = project.byPath.get(resolve(path, ref));
    return entry?.type === 'file' ? entry : null;
  }

  function rewriteCss(content, project, path, stack) {
    const localURL = ref => {
      const entry = localFile(project, path, ref);
      return entry ? resourceURL(entry, project, stack) : null;
    };
    return content
      .replace(/\/\*[\s\S]*?\*\/|(@import\s+)(?:"([^"]*)"|'([^']*)')|url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s][^)]*?))\s*\)/gi,
        (match, importRule, doubleImport, singleImport, doubleUrl, singleUrl, plainUrl) => {
          const url = localURL(doubleImport ?? singleImport ?? doubleUrl ?? singleUrl ?? plainUrl);
          if (!url) return match;
          return importRule ? importRule + '"' + url + '"' : 'url("' + url + '")';
        });
  }

  // Se ejecuta dentro del iframe, con acceso únicamente a los archivos de su vista previa.
  function previewRuntime(virtualOrigin, hasModules, token) {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request ? request.url : input, document.baseURI);
      if (url.origin !== virtualOrigin) return nativeFetch(input, init);
      const signal = init?.signal || request?.signal;
      if (signal?.aborted) throw signal.reason;

      const file = await new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const finish = (complete, result) => {
          clearTimeout(timeout);
          channel.port1.close();
          signal?.removeEventListener('abort', abort);
          complete(result);
        };
        const abort = () => finish(reject, signal.reason);
        const timeout = setTimeout(() => finish(reject, new TypeError('El archivo de vista previa no respondió.')), 8000);
        channel.port1.onmessage = ({ data }) => finish(resolve, data);
        signal?.addEventListener('abort', abort, { once: true });
        parent.postMessage({
          type: 'preview-resource',
          token,
          href: url.pathname,
          method: String(init?.method || request?.method || 'GET').toUpperCase(),
        }, '*', [channel.port2]);
      });
      const response = new Response(file.body, { status: file.status, headers: file.headers });
      Object.defineProperty(response, 'url', { value: url.href });
      return response;
    };

    if (hasModules) window.esmsInitOptions = { shimMode: true, fetch: window.fetch };

    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[href], a[xlink\\:href]');
      const href = (link?.getAttribute('href') || link?.getAttribute('xlink:href'))?.trim();
      if (!href || href.startsWith('//') || /^[\w+.-]+:/.test(href)) return;
      if (href.startsWith('#')) {
        event.preventDefault();
        try {
          const target = decodeURIComponent(href.slice(1));
          (document.getElementById(target) || document.getElementsByName(target)[0])?.scrollIntoView();
        } catch { /* La referencia no es un fragmento válido. */ }
        return;
      }
      const url = new URL(href, document.baseURI);
      if (url.origin !== virtualOrigin) return;
      event.preventDefault();
      parent.postMessage({ type: 'preview-navigate', token, href: url.pathname }, '*');
    });
  }

  async function loadModuleShims() {
    if (!moduleLoader) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      moduleLoader = fetch(moduleShims, { cache: 'force-cache', signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error('No se pudo cargar el soporte de módulos JavaScript.');
        return 'data:text/javascript;charset=utf-8,' + encodeURIComponent(await response.text());
      }).catch(err => {
        moduleLoader = null;
        throw new Error('No se pudo cargar el soporte de módulos JavaScript.', { cause: err });
      }).finally(() => clearTimeout(timer));
    }
    return moduleLoader;
  }

  async function buildSrcdoc(entry, project, path, token) {
    const doc = new DOMParser().parseFromString(entry.content || '', 'text/html');
    const modules = doc.querySelectorAll('script[type="module" i]');
    const hasModules = modules.length > 0;
    for (const script of modules) script.type = 'module-shim';
    if (hasModules) {
      for (const map of doc.querySelectorAll('script[type="importmap" i]')) map.type = 'importmap-shim';
      const loader = doc.createElement('script');
      loader.src = await loadModuleShims();
      loader.async = true;
      doc.head.prepend(loader);
    }

    const bridge = doc.createElement('script');
    bridge.textContent = `(${previewRuntime})(${JSON.stringify(virtualOrigin)}, ${hasModules}, ${JSON.stringify(token)});`;
    const base = doc.querySelector('base[href]') || doc.createElement('base');
    const baseURL = new URL(base.getAttribute('href') || '', virtualURL(path));
    base.href = baseURL.href;
    doc.head.prepend(base, bridge);

    const media = 'script[src]:not([type="module-shim"]), img[src], source[src], audio[src], video[src], track[src]';
    const references = [
      ['href', 'link[rel~="stylesheet"][href], svg image[href], svg use[href]'],
      ['src', media],
      ['poster', 'video[poster]'],
      ['xlink:href', 'svg image[xlink\\:href], svg use[xlink\\:href]'],
    ];
    if (baseURL.origin === virtualOrigin) {
      const basePath = decodeURIComponent(baseURL.pathname.slice(1));
      for (const [attribute, selector] of references) {
        for (const node of doc.querySelectorAll(selector)) {
          const found = localFile(project, basePath, node.getAttribute(attribute));
          if (found) node.setAttribute(attribute, resourceURL(found, project));
        }
      }
      for (const style of doc.querySelectorAll('style')) {
        style.textContent = rewriteCss(style.textContent, project, basePath, new Set());
      }
      for (const node of doc.querySelectorAll('[style]')) {
        node.setAttribute('style', rewriteCss(node.getAttribute('style'), project, basePath, new Set()));
      }
    }

    const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : '<!DOCTYPE html>';
    return doctype + '\n' + doc.documentElement.outerHTML;
  }

  async function projectPaths(projectId) {
    return ProjectFiles.paths(await DB.getAllByProject(projectId), projectId);
  }

  async function prepare(entry) {
    if (!isDocument(entry)) throw new Error('El archivo ya no está disponible para previsualizar.');
    const project = await projectPaths(entry.projectId);
    const path = project.pathById.get(entry.id);
    if (!path) throw new Error('No se encontró la ruta del archivo.');
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    return { srcdoc: await buildSrcdoc(entry, project, path, token), project, token };
  }

  function resolveRelativeEntry(project, href) {
    const entry = localFile(project, '', href);
    return isDocument(entry) ? entry : null;
  }

  function resource(project, href, method) {
    if (method !== 'GET' && method !== 'HEAD') return { status: 405, body: null };
    const entry = localFile(project, '', href);
    if (!entry) return { status: 404, body: null };

    const binary = ProjectFiles.binary(entry);
    const mime = ProjectFiles.mimeType(entry, binary);
    return {
      status: 200,
      headers: { 'Content-Type': binary ? mime : mime + '; charset=utf-8' },
      body: method === 'HEAD' ? null : binary ? ProjectFiles.bytes(binary.base64) : (entry.content || ''),
    };
  }

  return { isDocument, prepare, resolveRelativeEntry, resource };
})();
