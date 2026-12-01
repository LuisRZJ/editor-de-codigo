const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function loadScript(file, context, globals) {
  return vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8') + globals, context, { filename: file });
}

const files = loadScript('js/utilidades/projectFiles.js', { TextDecoder, TypeError, atob, btoa }, '\nProjectFiles');

function importBytes(name, type, bytes) {
  return files.read({ name, type, arrayBuffer: async () => Uint8Array.from(bytes).buffer });
}

test('la importación conserva binarios y distingue texto UTF-8 explícito', async () => {
  const original = [80, 75, 3, 4, 255, 254, 128, 0];
  const imported = await importBytes('archivo.zip', 'application/zip', original);
  assert.equal(imported.encoding, 'base64');
  assert.deepEqual(Array.from(files.bytes(imported.content)), original);
  const untyped = await importBytes('sin-extension', '', [255, 254, 128]);
  assert.equal(untyped.encoding, 'base64');
  assert.deepEqual(Array.from(files.bytes(untyped.content)), [255, 254, 128]);

  const text = '\uFEFFdata:image/png;base64,AA==';
  const literal = await importBytes('literal.txt', 'text/plain', new TextEncoder().encode(text));
  assert.equal(literal.encoding, 'utf8');
  assert.equal(literal.content, text);
  assert.equal(files.binary({ name: 'literal.txt', ...literal }), null);
});

test('las imágenes guardadas por la versión anterior conservan sus bytes', () => {
  const legacy = { name: 'icono.ico', content: 'data:application/octet-stream;base64,AAEC' };
  const image = files.binary(legacy);
  assert.equal(image.mime, 'image/x-icon');
  assert.deepEqual(Array.from(files.bytes(image.base64)), [0, 1, 2]);
});

test('las rutas duplicadas y los nombres que forman rutas ambiguas se rechazan', () => {
  const rootEntry = { id: 'root-p', parentId: null, type: 'folder' };
  const entry = { id: 'first', parentId: rootEntry.id, name: 'index.html', type: 'file' };
  assert.throws(() => files.paths([rootEntry, entry, { ...entry, id: 'second' }], 'p'), /misma ruta/);
  const unique = files.paths([rootEntry, entry, { ...entry, id: 'second', name: 'otro.html' }], 'p');
  assert.equal(unique.byPath.size, 2);
  for (const name of ['..', '.', 'sub/archivo', 'sub\\archivo']) assert.equal(files.validName(name), false);
});

test('el service worker excluye la API del respaldo y retira su caché anterior', async () => {
  const listeners = new Map();
  const deleted = [];
  let claimed = false;
  const origin = 'https://editor.test';
  loadScript('sw.js', {
    URL, Response,
    self: {
      registration: { scope: origin + '/' },
      addEventListener: (type, handler) => listeners.set(type, handler),
      clients: { claim: async () => { claimed = true; } },
    },
    caches: {
      keys: async () => ['editor-pwa-cache-v1', 'editor-pwa-cache-v2', 'otra-app'],
      delete: async name => deleted.push(name),
      open: async () => ({
        keys: async () => [{ url: origin + '/api/backup?action=test' }, { url: origin + '/index.html' }],
        delete: async request => deleted.push(request.url),
      }),
    },
  }, '');
  let activation;
  listeners.get('activate')({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.equal(claimed, true);
  assert.deepEqual(deleted, ['editor-pwa-cache-v1', origin + '/api/backup?action=test']);

  for (const method of ['GET', 'POST']) {
    listeners.get('fetch')({
      request: { url: origin + '/api/backup', method },
      respondWith: () => assert.fail('El service worker interceptó el respaldo.'),
    });
  }

  let legacy;
  listeners.get('fetch')({
    request: { url: origin + '/preview-sandboxed/proyecto/index.html', method: 'GET' },
    respondWith: response => { legacy = response; },
  });
  assert.equal(legacy.status, 410);
  assert.equal(legacy.headers.get('Content-Security-Policy'), 'sandbox');
});

test('la función de respaldo envía no-store desde el inicio de la respuesta', async () => {
  const handler = require('../api/backup.js');
  const headers = new Map();
  await handler({ method: 'OPTIONS' }, {
    setHeader: (name, value) => headers.set(name, value),
    status(code) {
      assert.equal(code, 200);
      return this;
    },
    end() {},
  });
  assert.equal(headers.get('Cache-Control'), 'private, no-store');
});
