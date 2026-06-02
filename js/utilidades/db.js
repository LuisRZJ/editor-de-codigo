/**
 * db.js — capa de acceso a IndexedDB
 *
 * Esquema v2:
 *   BD: "CodeEditorDB"   versión: 2
 *   objectStore: "projects"
 *     keyPath: "id"
 *     { id, name, createdAt, updatedAt }
 *   objectStore: "entries"
 *     keyPath: "id"
 *     índice "parentId"    — hijos de una carpeta
 *     índice "projectId"   — todas las entradas de un proyecto
 *     { id, name, type, parentId, projectId, content, createdAt, updatedAt }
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

  function _uid() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  // ── API: Proyectos ────────────────────────────────────────────

  async function getProjects() {
    const { [PROJECTS]: store } = await _tx(PROJECTS);
    const all = await _promisify(store.getAll());
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }

  async function createProject(name) {
    const { [PROJECTS]: ps, [STORE]: es } = await _tx([PROJECTS, STORE], 'readwrite');
    const now    = new Date().toISOString();
    const projId = _uid();
    const rootId = 'root-' + projId;
    const proj   = { id: projId, name, createdAt: now, updatedAt: now };
    await _promisify(ps.add(proj));
    await _promisify(es.add({
      id: rootId, name: 'root', type: 'folder',
      parentId: null, projectId: projId,
      content: null, createdAt: now, updatedAt: now,
    }));
    return proj;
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

  async function removeProject(id) {
    const { [PROJECTS]: ps, [STORE]: es } = await _tx([PROJECTS, STORE], 'readwrite');
    // Eliminar todas las entradas del proyecto
    const idx      = es.index('projectId');
    const entries  = await _promisify(idx.getAll(id));
    for (const e of entries) await _promisify(es.delete(e.id));
    await _promisify(ps.delete(id));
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

  async function create(type, name, parentId, content = '') {
    const { [STORE]: store } = await _tx(STORE, 'readwrite');
    // Heredar projectId del padre
    const parent = await _promisify(store.get(parentId));
    const now    = new Date().toISOString();
    const entry  = {
      id:        _uid(),
      name,
      type,
      parentId,
      projectId: parent ? parent.projectId : null,
      content:   type === 'file' ? content : null,
      createdAt: now,
      updatedAt: now,
    };
    await _promisify(store.add(entry));
    return entry;
  }

  async function rename(id, newName) {
    const { [STORE]: store } = await _tx(STORE, 'readwrite');
    const entry = await _promisify(store.get(id));
    if (!entry) throw new Error(`Entrada no encontrada: ${id}`);
    entry.name      = newName;
    entry.updatedAt = new Date().toISOString();
    await _promisify(store.put(entry));
    return entry;
  }

  async function saveContent(id, content) {
    const { [STORE]: store } = await _tx(STORE, 'readwrite');
    const entry = await _promisify(store.get(id));
    if (!entry) throw new Error(`Entrada no encontrada: ${id}`);
    entry.content   = content;
    entry.updatedAt = new Date().toISOString();
    await _promisify(store.put(entry));
    return entry;
  }

  async function remove(id) {
    const { [STORE]: store } = await _tx(STORE, 'readwrite');
    async function _del(entryId) {
      const children = await _promisify(store.index('parentId').getAll(entryId));
      for (const c of children) await _del(c.id);
      await _promisify(store.delete(entryId));
    }
    await _del(id);
  }

  async function move(id, newParentId) {
    async function _isDescendant(ancestorId, candidateId) {
      if (candidateId === ancestorId) return true;
      const { [STORE]: s } = await _tx(STORE);
      const e = await _promisify(s.get(candidateId));
      if (!e || !e.parentId) return false;
      return _isDescendant(ancestorId, e.parentId);
    }
    if (await _isDescendant(id, newParentId))
      throw new Error('No se puede mover una carpeta dentro de sí misma.');
    const { [STORE]: store } = await _tx(STORE, 'readwrite');
    const entry = await _promisify(store.get(id));
    if (!entry) throw new Error(`Entrada no encontrada: ${id}`);
    entry.parentId  = newParentId;
    entry.updatedAt = new Date().toISOString();
    await _promisify(store.put(entry));
    return entry;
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
    const projects = await getProjects();
    const entries = await getAll();

    const { [SETTINGS]: store } = await _tx(SETTINGS);
    const settings = await _promisify(store.getAll());

    // Excluir claves de configuración de conexión de GitHub de la exportación
    const excludedKeys = new Set(['githubOwner', 'githubRepo', 'githubPat']);
    const filteredSettings = settings.filter(s => !excludedKeys.has(s.key));

    return JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      projects,
      entries,
      settings: filteredSettings
    });
  }

  async function importDatabase(jsonData) {
    const data = JSON.parse(jsonData);
    if (!data.projects || !data.entries || !data.settings) {
      throw new Error("El archivo de respaldo no contiene datos de Code Editor válidos.");
    }

    // Guardar credenciales de GitHub actuales antes de limpiar IndexedDB
    const owner = await getSetting('githubOwner');
    const repo = await getSetting('githubRepo');
    const pat = await getSetting('githubPat');

    // Iniciar transacción de escritura en todos los almacenes
    const { [PROJECTS]: pStore, [STORE]: eStore, [SETTINGS]: sStore } = 
      await _tx([PROJECTS, STORE, SETTINGS], 'readwrite');

    // Limpiar almacenes
    await _promisify(pStore.clear());
    await _promisify(eStore.clear());
    await _promisify(sStore.clear());

    // Insertar proyectos
    for (const p of data.projects) {
      await _promisify(pStore.put(p));
    }

    // Insertar entradas (archivos y carpetas)
    for (const e of data.entries) {
      await _promisify(eStore.put(e));
    }

    // Insertar configuraciones generales
    for (const s of data.settings) {
      await _promisify(sStore.put(s));
    }

    // Restaurar credenciales de GitHub del dispositivo actual
    if (owner) await _promisify(sStore.put({ key: 'githubOwner', value: owner }));
    if (repo)  await _promisify(sStore.put({ key: 'githubRepo', value: repo }));
    if (pat)   await _promisify(sStore.put({ key: 'githubPat', value: pat }));
  }

  return {
    // Proyectos
    getProjects, createProject, renameProject, removeProject,
    // Entradas
    getChildren, getEntry, create, rename, saveContent, remove, move,
    getAll, getAllByProject,
    // Configuraciones
    getSetting, setSetting,
    // Respaldo
    exportDatabase, importDatabase
  };
})();
