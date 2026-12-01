/** Representación de archivos y rutas compartida por el editor y su service worker. */
const ProjectFiles = (() => {
  const types = {
    html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
    css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif',
    ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
    wasm: 'application/wasm', zip: 'application/zip', pdf: 'application/pdf',
    mp3: 'audio/mpeg', mp4: 'video/mp4', ogg: 'audio/ogg', webm: 'video/webm',
    xml: 'application/xml', txt: 'text/plain',
  };
  const textMime = /^(?:text\/|(?:application\/(?:javascript|json|[\w.+-]+\+json|xml|[\w.+-]+\+xml|x-yaml)|image\/svg\+xml)$)/i;
  const rasterImage = /^image\/(?!svg\+xml$)/i;
  const legacyData = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i;
  const validMime = /^[\w.+-]+\/[\w.+-]+$/;

  function extension(name) {
    return name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  }

  function binary(entry) {
    if (entry.encoding === 'base64') {
      return { mime: validMime.test(entry.mimeType) ? entry.mimeType : 'application/octet-stream', base64: entry.content };
    }
    const knownType = types[extension(entry.name)];
    if (!entry.encoding && rasterImage.test(knownType) && entry.content?.startsWith('data:')) {
      const match = legacyData.exec(entry.content);
      if (match && (rasterImage.test(match[1]) || match[1] === 'application/octet-stream')) {
        return { mime: rasterImage.test(match[1]) ? match[1] : knownType, base64: match[2] };
      }
    }
    return null;
  }

  function mimeType(entry, stored = binary(entry)) {
    const ext = extension(entry.name);
    return Object.hasOwn(types, ext) ? types[ext] : stored?.mime || 'text/plain';
  }

  function bytes(base64) {
    return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  }

  function base64(input) {
    const chunks = [];
    for (let offset = 0; offset < input.length; offset += 0x8000) {
      chunks.push(String.fromCharCode(...input.subarray(offset, offset + 0x8000)));
    }
    return btoa(chunks.join(''));
  }

  async function read(file) {
    const input = new Uint8Array(await file.arrayBuffer());
    const ext = extension(file.name);
    const type = Object.hasOwn(types, ext) ? types[ext] : file.type;
    if (!type || type === 'application/octet-stream' || textMime.test(type)) {
      try {
        const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
        if (!/[\u0000-\u0008\u000B\u000E-\u001F\u007F]/.test(content)) return { content, encoding: 'utf8' };
      } catch (err) {
        if (!(err instanceof TypeError)) throw err;
      }
    }
    const mimeType = validMime.test(type) ? type : 'application/octet-stream';
    return { content: base64(input), encoding: 'base64', mimeType };
  }

  function validName(name) {
    return typeof name === 'string' && name.trim().length > 0 && name !== '.' && name !== '..' && !/[/\\\u0000-\u001F]/.test(name);
  }

  function paths(entries, projectId) {
    const rootId = `root-${projectId}`;
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const byPath = new Map();
    const pathById = new Map([[rootId, '']]);
    const visiting = new Set();

    function pathFor(id) {
      if (pathById.has(id)) return pathById.get(id);
      const entry = byId.get(id);
      if (!entry || visiting.has(id) || !validName(entry.name) || !entry.parentId || byId.get(entry.parentId)?.type !== 'folder') {
        throw new Error(`Ruta inválida en el proyecto: ${entry?.name || id}.`);
      }
      visiting.add(id);
      const parent = pathFor(entry.parentId);
      visiting.delete(id);
      const path = parent ? `${parent}/${entry.name}` : entry.name;
      if (byPath.has(path)) throw new Error(`Hay entradas con la misma ruta «${path}». Renombra o mueve una desde el explorador.`);
      pathById.set(id, path);
      byPath.set(path, entry);
      return path;
    }

    for (const entry of entries) pathFor(entry.id);
    return { byPath, pathById };
  }

  return { extension, binary, mimeType, bytes, read, validName, paths };
})();
