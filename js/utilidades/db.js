/**
 * db.js — capa de acceso a IndexedDB
 *
 * Esquema actual:
 *   BD: "CodeEditorDB"   versión: 4
 *   objectStore: "projects"
 *     keyPath: "id"
 *     { id, name, createdAt, updatedAt }
 *   objectStore: "entries"
 *     keyPath: "id"
 *     índice "parentId"    — hijos de una carpeta
 *     índice "projectId"   — todas las entradas de un proyecto
 *     { id, name, type, parentId, projectId, content, encoding?, mimeType?, createdAt, updatedAt }
 *
 * Cada proyecto tiene una carpeta raíz virtual con id = "root-{projectId}".
 *
 * Migración v1→v2:
 *   - Se crea el proyecto por defecto "Mi Proyecto".
 *   - Todas las entradas v1 (incluida 'root') reciben projectId del proyecto por defecto.
 *   - La entrada 'root' original pasa a ser 'root-{projectId}' (se añade alias).
 */

const DB = (() => {
  const DB_NAME    = 'CodeEditorDB';
  const DB_VERSION = 4;
  const STORE      = 'entries';
  const PROJECTS   = 'projects';
  const SETTINGS   = 'settings';
  const LOCAL_SETTINGS = new Set(['githubOwner', 'githubRepo', 'githubPat', 'backupPassword']);

  let _db = null;
  let _openPromise = null;

  // ── Helpers ──────────────────────────────────────────────────

  async function _migrateLocalStorage(db) {
    const keysToMigrate = {
      'editorActiveProjectId': 'activeProjectId',
      'editorTheme': 'theme',
      'editorFontSize': 'fontSize'
    };

    let needsMigration = false;
    for (const lsKey of Object.keys(keysToMigrate)) {
      if (localStorage.getItem(lsKey) !== null) {
        needsMigration = true;
        break;
      }
    }

    if (!needsMigration) return;

    const tx = db.transaction([SETTINGS], 'readwrite');
    const store = tx.objectStore(SETTINGS);

    for (const [lsKey, dbKey] of Object.entries(keysToMigrate)) {
      const val = localStorage.getItem(lsKey);
      if (val !== null) {
        let parsedVal = val;
        if (dbKey === 'fontSize') {
          const num = parseInt(val, 10);
          if (!isNaN(num)) parsedVal = num;
        }
        store.put({ key: dbKey, value: parsedVal });
      }
    }

    return new Promise((resolve) => {
      tx.oncomplete = () => {
        for (const lsKey of Object.keys(keysToMigrate)) {
          localStorage.removeItem(lsKey);
        }
        resolve();
      };
      tx.onerror = () => {
        console.error("Error al migrar localStorage a IndexedDB", tx.error);
        resolve();
      };
    });
  }

  function _open() {
    if (_db) return Promise.resolve(_db);
    if (_openPromise) return _openPromise;

    _openPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onblocked = () => {
        console.warn("La apertura de la base de datos está bloqueada por una conexión antigua.");
      };

      req.onupgradeneeded = (e) => {
        const db      = e.target.result;
        const oldVer  = e.oldVersion;

        // ── Creación desde cero (v0 → v3) ──────────────────
        if (oldVer < 1) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('parentId',  'parentId',  { unique: false });
          store.createIndex('projectId', 'projectId', { unique: false });
        }

        if (oldVer < 2) {
          // Crear object store de proyectos
          if (!db.objectStoreNames.contains(PROJECTS)) {
            db.createObjectStore(PROJECTS, { keyPath: 'id' });
          }
        }

        if (oldVer < 4) {
          // Crear object store de configuraciones
          if (!db.objectStoreNames.contains(SETTINGS)) {
            db.createObjectStore(SETTINGS, { keyPath: 'key' });
          }
        }

        // ── Migración de datos (v1 → v2) ───────────────────
        // Se ejecuta en la misma transacción de upgrade.
        if (oldVer === 1) {
          const now      = new Date().toISOString();
          const projId   = _uid();
          const rootId   = 'root-' + projId;
          const projStore = e.target.transaction.objectStore(PROJECTS);
          const entStore  = e.target.transaction.objectStore(STORE);

          // Añadir índice projectId si no existe aún (v1 no lo tenía)
          if (!entStore.indexNames.contains('projectId')) {
            entStore.createIndex('projectId', 'projectId', { unique: false });
          }

          // Guardar proyecto por defecto
          projStore.add({ id: projId, name: 'Mi Proyecto', createdAt: now, updatedAt: now });

          // Leer TODAS las entradas v1 y asignarles projectId
          const cursor = entStore.openCursor();
          cursor.onsuccess = (ce) => {
            const cur = ce.target.result;
            if (!cur) return;
            const entry = cur.value;
            entry.projectId = projId;
            if (entry.id === 'root') {
              // Clonar la raíz con el nuevo id
              const newRoot = { ...entry, id: rootId };
              entStore.add(newRoot);
              entStore.delete('root');
            } else {
              // Actualizar parentId si apuntaba a 'root'
              if (entry.parentId === 'root') entry.parentId = rootId;
              cur.update(entry);
            }
            cur.continue();
          };
        }

        // ── Primera vez (v0 → v3): crear proyecto + raíz ───
        if (oldVer === 0) {
          const now    = new Date().toISOString();
          const projId = _uid();
          const rootId = 'root-' + projId;
          e.target.transaction.objectStore(PROJECTS)
            .add({ id: projId, name: 'Mi Proyecto', createdAt: now, updatedAt: now });
          e.target.transaction.objectStore(STORE)
            .add({
              id: rootId, name: 'root', type: 'folder',
              parentId: null, projectId: projId,
              content: null, createdAt: now, updatedAt: now,
            });
        }
      };

      req.onsuccess = async (e) => {
        _db = e.target.result;
        _db.onversionchange = () => {
          _db.close();
          _db = null;
          _openPromise = null;
          console.log("Conexión de DB cerrada debido a cambio de versión en otra pestaña.");
        };
        try {
          await _migrateLocalStorage(_db);
        } catch (err) {
          console.error("Error durante la migración de LocalStorage:", err);
        }
        resolve(_db);
      };
      req.onerror   = ()  => {
        _openPromise = null;
        reject(req.error);
      };
    });

    return _openPromise;
  }

  function _tx(storeNames, mode = 'readonly') {
    const stores = Array.isArray(storeNames) ? storeNames : [storeNames];
    return _open().then(db => {
      const tx = db.transaction(stores, mode);
      const result = {};
      stores.forEach(s => (result[s] = tx.objectStore(s)));
      return result;
    });
  }

  function _promisify(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  async function _write(storeNames, operation) {
    const db = await _open();
    const tx = db.transaction(storeNames, 'readwrite');
    const done = new Promise(resolve => {
      tx.oncomplete = () => resolve(null);
      tx.onabort = () => resolve(tx.error || new Error('La escritura local se canceló.'));
    });
    let value;
    try {
      value = await operation(...storeNames.map(name => tx.objectStore(name)));
    } catch (err) {
      try { tx.abort(); } catch (abortError) {
        if (abortError.name !== 'InvalidStateError') throw abortError;
      }
      await done;
      throw err;
    }
    const error = await done;
    if (error) throw error;
    return value;
  }

  function _uid() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  // ── API: Proyectos ────────────────────────────────────────────

  async function getProjects() {
    const { [PROJECTS]: store } = await _tx(PROJECTS);
    const all = await _promisify(store.getAll());
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }

  function createProject(name, files = []) {
    return _write([PROJECTS, STORE], async (ps, es) => {
      const now = new Date().toISOString();
      const proj = { id: _uid(), name, createdAt: now, updatedAt: now };
      const rootId = 'root-' + proj.id;
      await _promisify(ps.add(proj));
      await _promisify(es.add({
        id: rootId, name: 'root', type: 'folder', parentId: null, projectId: proj.id,
        content: null, createdAt: now, updatedAt: now,
      }));
      await _importFiles(es, rootId, files);
      return proj;
    });
  }

  async function renameProject(id, newName) {
    const { [PROJECTS]: store } = await _tx(PROJECTS, 'readwrite');
    const proj = await _promisify(store.get(id));
    if (!proj) throw new Error(`Proyecto no encontrado: ${id}`);
    proj.name      = newName;
    proj.updatedAt = new Date().toISOString();
    await _promisify(store.put(proj));
    return proj;
  }

  function removeProject(id) {
    return _write([PROJECTS, STORE], async (ps, es) => {
      const entries = await _promisify(es.index('projectId').getAllKeys(id));
      for (const entryId of entries) await _promisify(es.delete(entryId));
      await _promisify(ps.delete(id));
    });
  }

  // ── API: Entradas ─────────────────────────────────────────────

  async function getChildren(parentId) {
    const { [STORE]: store } = await _tx(STORE);
    return _promisify(store.index('parentId').getAll(parentId));
  }

  async function getEntry(id) {
    const { [STORE]: store } = await _tx(STORE);
    return _promisify(store.get(id));
  }

  function _validateName(name) {
    if (!ProjectFiles.validName(name)) throw new Error(`Nombre de archivo o carpeta inválido: «${name}».`);
  }

  function _nameConflict(name) {
    return new Error(`Ya hay un archivo o carpeta con el nombre «${name}» en esa ubicación.`);
  }

  async function _folder(store, id) {
    const entry = await _promisify(store.get(id));
    if (!entry || entry.type !== 'folder') throw new Error('La carpeta de destino ya no existe.');
    return entry;
  }

  async function _checkName(store, parentId, name, exceptId) {
    _validateName(name);
    const siblings = await _promisify(store.index('parentId').getAll(parentId));
    if (siblings.some(entry => entry.name === name && entry.id !== exceptId)) throw _nameConflict(name);
  }

  async function _addEntry(store, type, name, parent, file = { content: '', encoding: 'utf8' }) {
    const now = new Date().toISOString();
    const entry  = {
      id:        _uid(),
      name,
      type,
      parentId:  parent.id,
      projectId: parent.projectId,
      ...(type === 'file' ? file : { content: null }),
      createdAt: now,
      updatedAt: now,
    };
    await _promisify(store.add(entry));
    return entry;
  }

  function create(type, name, parentId, content = '') {
    return _write([STORE], async store => {
      const parent = await _folder(store, parentId);
      await _checkName(store, parentId, name);
      return _addEntry(store, type, name, parent, { content, encoding: 'utf8' });
    });
  }

  async function _importFiles(store, rootId, files) {
    if (!files.length) return;
    const root = await _folder(store, rootId);
    const childrenByFolder = new Map();

    for (const { path, content, encoding, mimeType } of files) {
      let parent = root;
      for (const [index, name] of path.entries()) {
        _validateName(name);
        const isFile = index === path.length - 1;
        if (!childrenByFolder.has(parent.id)) {
          const children = await _promisify(store.index('parentId').getAll(parent.id));
          const byName = new Map();
          for (const child of children) byName.set(child.name, byName.has(child.name) ? null : child);
          childrenByFolder.set(parent.id, byName);
        }
        const siblings = childrenByFolder.get(parent.id);
        if (siblings.has(name)) {
          const existing = siblings.get(name);
          if (isFile || existing?.type !== 'folder') throw _nameConflict(path.slice(0, index + 1).join('/'));
          parent = existing;
          continue;
        }
        const entry = await _addEntry(store, isFile ? 'file' : 'folder', name, parent, { content, encoding, mimeType });
        siblings.set(name, entry);
        parent = entry;
      }
    }
  }

  function importFiles(rootId, files) {
    return _write([STORE], store => _importFiles(store, rootId, files));
  }

  function rename(id, newName) {
    return _write([STORE], async store => {
      const entry = await _promisify(store.get(id));
      if (!entry?.parentId) throw new Error('La entrada ya no existe o es la raíz del proyecto.');
      if (entry.name === newName) return entry;
      await _checkName(store, entry.parentId, newName, id);
      entry.name = newName;
      entry.updatedAt = new Date().toISOString();
      await _promisify(store.put(entry));
      return entry;
    });
  }

  function saveContent(id, content) {
    return _write([STORE], async store => {
      const entry = await _promisify(store.get(id));
      if (entry?.type !== 'file') throw new Error(`Archivo no encontrado: ${id}`);
      entry.content = content;
      entry.encoding = 'utf8';
      delete entry.mimeType;
      entry.updatedAt = new Date().toISOString();
      await _promisify(store.put(entry));
    });
  }

  function remove(id) {
    return _write([STORE], async store => {
      const ids = [id];
      for (const entryId of ids) {
        ids.push(...await _promisify(store.index('parentId').getAllKeys(entryId)));
        await _promisify(store.delete(entryId));
      }
      return ids;
    });
  }

  function move(id, newParentId) {
    return _write([STORE], async store => {
      const entry = await _promisify(store.get(id));
      if (!entry?.parentId) throw new Error('La entrada ya no existe o es la raíz del proyecto.');
      if (entry.parentId === newParentId) return entry;
      const parent = await _folder(store, newParentId);
      if (parent.projectId !== entry.projectId) throw new Error('La carpeta pertenece a otro proyecto.');
      const visited = new Set([id]);
      for (let node = parent; node; node = node.parentId ? await _folder(store, node.parentId) : null) {
        if (visited.has(node.id)) throw new Error('El movimiento crearía una ruta circular.');
        visited.add(node.id);
      }
      await _checkName(store, newParentId, entry.name, id);
      entry.parentId = newParentId;
      entry.updatedAt = new Date().toISOString();
      await _promisify(store.put(entry));
      return entry;
    });
  }

  async function getAll() {
    const { [STORE]: store } = await _tx(STORE);
    return _promisify(store.getAll());
  }

  /** Devuelve todas las entradas de un proyecto específico */
  async function getAllByProject(projectId) {
    const { [STORE]: store } = await _tx(STORE);
    return _promisify(store.index('projectId').getAll(projectId));
  }

  async function getSetting(key, defaultValue = null) {
    const { [SETTINGS]: store } = await _tx(SETTINGS);
    const res = await _promisify(store.get(key));
    return res ? res.value : defaultValue;
  }

  async function setSetting(key, value) {
    const { [SETTINGS]: store } = await _tx(SETTINGS, 'readwrite');
    await _promisify(store.put({ key, value }));
    return value;
  }

  async function exportDatabase() {
    const stores = await _tx([PROJECTS, STORE, SETTINGS]);
    const [projects, entries, settings] = await Promise.all(
      [PROJECTS, STORE, SETTINGS].map(name => _promisify(stores[name].getAll()))
    );

    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      projects,
      entries,
      settings: settings.filter(setting => !LOCAL_SETTINGS.has(setting.key))
    });
  }

  async function importDatabase(jsonData) {
    const data = JSON.parse(jsonData);
    if (!data || !Array.isArray(data.projects) || !data.projects.length ||
        !Array.isArray(data.entries) || !Array.isArray(data.settings)) {
      throw new Error("El archivo de respaldo no contiene datos de Code Editor válidos.");
    }

    await _write([PROJECTS, STORE, SETTINGS], async (pStore, eStore, sStore) => {
      const localSettings = await Promise.all([...LOCAL_SETTINGS].map(key => _promisify(sStore.get(key))));
      await _promisify(pStore.clear());
      await _promisify(eStore.clear());
      await _promisify(sStore.clear());
      for (const project of data.projects) await _promisify(pStore.add(project));
      for (const entry of data.entries) await _promisify(eStore.add(entry));
      for (const setting of data.settings) {
        if (!LOCAL_SETTINGS.has(setting.key)) await _promisify(sStore.add(setting));
      }
      for (const setting of localSettings) {
        if (setting) await _promisify(sStore.add(setting));
      }
    });
  }

  return {
    // Proyectos
    getProjects, createProject, renameProject, removeProject,
    // Entradas
    getChildren, getEntry, create, importFiles, rename, saveContent, remove, move,
    getAll, getAllByProject,
    // Configuraciones
    getSetting, setSetting,
    // Respaldo
    exportDatabase, importDatabase
  };
})();
