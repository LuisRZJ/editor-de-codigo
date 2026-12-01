/**
 * fileTree.js — renderiza y gestiona el árbol de archivos del sidebar
 *
 * Depende de: DB (db.js)
 * Expone:     FileTree (objeto global)
 */

const FileTree = (() => {
  const container  = document.getElementById('file-tree');
  const ctxMenu    = document.getElementById('context-menu');

  let _ctxTarget   = null;   // { id, type, parentId } del nodo sobre el que se abrió el menú
  let _onOpenFile  = null;   // callback(entry) cuando se abre un archivo

  // ── Utilidades DOM ──────────────────────────────────────────

  function _icon(type, isOpen, name = '') {
    if (type === 'folder') return isOpen ? '📂' : '📁';
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const i = (cls, txt) => `<span class="file-icon file-icon--${cls}">${txt}</span>`;
    switch (ext) {
      // Web
      case 'html': case 'htm':              return i('html',   '&lt;/&gt;');
      case 'css':                            return i('css',    '#');
      case 'scss': case 'sass':             return i('scss',   'S#');
      case 'less':                           return i('less',   'L#');
      case 'js':   case 'mjs': case 'cjs':  return i('js',     'JS');
      case 'jsx':                            return i('jsx',    'JX');
      case 'ts':                             return i('ts',     'TS');
      case 'tsx':                            return i('tsx',    'TX');
      // Data / config
      case 'json': case 'jsonc':            return i('json',   '{}');
      case 'xml':                            return i('xml',    'XML');
      case 'svg':                            return i('svg',    'SVG');
      // Imágenes
      case 'png':                            return i('img',    'PNG');
      case 'jpg':  case 'jpeg':             return i('img',    'JPG');
      case 'gif':                            return i('img',    'GIF');
      case 'webp':                           return i('img',    'WEBP');
      case 'bmp':                            return i('img',    'BMP');
      case 'ico':                            return i('img',    'ICO');
      case 'avif':                           return i('img',    'AVIF');
      case 'tiff': case 'tif':             return i('img',    'TIFF');
      case 'yaml': case 'yml':              return i('yaml',   'YML');
      case 'toml': case 'ini': case 'env':  return i('ini',    'CFG');
      // Docs
      case 'md':   case 'mdx':             return i('md',     'MD');
      // Backend / scripts
      case 'py':                             return i('py',     'PY');
      case 'rb':                             return i('rb',     'RB');
      case 'php':                            return i('php',    'PHP');
      case 'java':                           return i('java',   'JV');
      case 'kt':                             return i('kt',     'KT');
      case 'cs':                             return i('cs',     'C#');
      case 'cpp': case 'cc': case 'cxx': case 'hpp': return i('cpp', 'C++');
      case 'c':   case 'h':                 return i('c',      'C');
      case 'go':                             return i('go',     'GO');
      case 'rs':                             return i('rs',     'RS');
      case 'swift':                          return i('swift',  'SW');
      case 'sh': case 'bash': case 'zsh':   return i('sh',     'SH');
      case 'ps1':                            return i('ps1',    'PS');
      case 'sql':                            return i('sql',    'SQL');
      case 'lua':                            return i('lua',    'LUA');
      case 'dart':                           return i('dart',   'DT');
      case 'r':                              return i('r',      'R');
      default:                               return '📄';
    }
  }

  function _indent(level) {
    return level * 16; // px por nivel
  }

  // ── Renderizado recursivo ───────────────────────────────────

  async function _renderChildren(parentId, parentEl, level) {
    const children = await DB.getChildren(parentId);
    const nameCounts = new Map();
    for (const entry of children) nameCounts.set(entry.name, (nameCounts.get(entry.name) || 0) + 1);

    // Ordenar: carpetas primero, luego archivos; ambos alfabéticos
    children.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of children) {
      const nodeEl = _createNode(entry, level, nameCounts.get(entry.name) > 1);
      parentEl.appendChild(nodeEl);

      if (entry.type === 'folder') {
        const childrenEl = document.createElement('div');
        childrenEl.className = 'tree-children';
        childrenEl.dataset.parentId = entry.id;
        childrenEl.style.display = 'none';
        parentEl.appendChild(childrenEl);
      }
    }
  }

  function _createNode(entry, level, duplicate) {
    const node = document.createElement('div');
    node.className   = `tree-node${entry.type === 'folder' ? ' is-folder' : ''}`;
    node.dataset.id  = entry.id;
    node.dataset.type = entry.type;
    node.style.paddingLeft = `${8 + _indent(level)}px`;

    const arrow = document.createElement('span');
    arrow.className = 'node-arrow';
    arrow.textContent = entry.type === 'folder' ? '▶' : '';

    const icon = document.createElement('span');
    icon.className = 'node-icon';
    icon.innerHTML = _icon(entry.type, false, entry.name);

    const label = document.createElement('span');
    label.className = 'node-label';
    label.textContent = duplicate ? `${entry.name} · nombre repetido` : entry.name;

    node.append(arrow, icon, label);

    // ── Eventos ──
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      _handleNodeClick(node, entry, level);
    });

    node.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      _openContextMenu(e, entry);
    });

    return node;
  }

  async function _handleNodeClick(node, entry, level) {
    // Deseleccionar anterior
    container.querySelectorAll('.tree-node.selected')
      .forEach(n => n.classList.remove('selected'));
    node.classList.add('selected');

    if (entry.type === 'folder') {
      const isOpen      = node.classList.toggle('open');
      const iconEl     = node.querySelector('.node-icon');
      iconEl.innerHTML = _icon('folder', isOpen);

      // Buscar el contenedor de hijos que sigue al nodo
      const childrenEl = node.nextElementSibling;
      if (!childrenEl || childrenEl.dataset.parentId !== entry.id) return;

      if (isOpen) {
        childrenEl.style.display = '';
        // Cargar hijos si todavía está vacío
        if (!childrenEl.dataset.loaded) {
          await _renderChildren(entry.id, childrenEl, level + 1);
          childrenEl.dataset.loaded = 'true';
        }
      } else {
        childrenEl.style.display = 'none';
      }
    } else {
      // Archivo: abrir en editor
      if (_onOpenFile) {
        const full = await DB.getEntry(entry.id);
        _onOpenFile(full);
      }
    }
  }

  // ── Menú contextual ─────────────────────────────────────────

  function _openContextMenu(e, entry) {
    _ctxTarget = entry;

    // Mostrar u ocultar ítems según el tipo de nodo
    const isFolder = entry.type === 'folder';
    ctxMenu.querySelector('[data-action="new-file"]').style.display   = isFolder ? '' : 'none';
    ctxMenu.querySelector('[data-action="new-folder"]').style.display = isFolder ? '' : 'none';
    ctxMenu.querySelector('.context-menu__separator').style.display   = isFolder ? '' : 'none';

    // Posicionar
    ctxMenu.style.left = `${e.clientX}px`;
    ctxMenu.style.top  = `${e.clientY}px`;
    ctxMenu.classList.remove('hidden');

    // Ajustar posición si se sale de pantalla
    const rect = ctxMenu.getBoundingClientRect();
    if (rect.right  > window.innerWidth)  ctxMenu.style.left = `${e.clientX - rect.width}px`;
    if (rect.bottom > window.innerHeight) ctxMenu.style.top  = `${e.clientY - rect.height}px`;
  }

  function _closeContextMenu() {
    ctxMenu.classList.add('hidden');
    _ctxTarget = null;
  }

  document.addEventListener('click',       _closeContextMenu);

  ctxMenu.addEventListener('click', async (e) => {
    const li     = e.target.closest('li[data-action]');
    if (!li || !_ctxTarget) return;
    const action = li.dataset.action;
    const target = _ctxTarget;
    _closeContextMenu();

    if (action === 'rename') {
      const newName = await Modal.prompt(`Renombrar "${target.name}"`, target.name);
      if (newName && newName.trim()) {
        try {
          const entry = await DB.rename(target.id, newName.trim());
          document.dispatchEvent(new CustomEvent('entry-renamed', { detail: entry }));
          await refresh();
        } catch (err) {
          await Modal.notice(err.message);
        }
      }
    }

    if (action === 'move') {
      await _moveEntry(target);
    }

    if (action === 'delete') {
      const ok = await Modal.confirm(`¿Eliminar "${target.name}"? Esta acción no se puede deshacer.`);
      if (ok) {
        try {
          const ids = await Editor.withSavedFiles(() => DB.remove(target.id));
          document.dispatchEvent(new CustomEvent('entry-deleted', { detail: { ids } }));
          await refresh();
        } catch (err) {
          await Modal.notice(err.message);
        }
      }
    }

    if (action === 'new-file') {
      const parentId = target.type === 'folder' ? target.id : (target.parentId || Projects.getActiveRootId());
      await _createNew('file', parentId);
    }

    if (action === 'new-folder') {
      const parentId = target.type === 'folder' ? target.id : (target.parentId || Projects.getActiveRootId());
      await _createNew('folder', parentId);
    }
  });

  // ── Creación desde botones de topbar ────────────────────────

  document.getElementById('btn-new-file').addEventListener('click', () => {
    _createNew('file', Projects.getActiveRootId());
  });

  document.getElementById('btn-new-folder').addEventListener('click', () => {
    _createNew('folder', Projects.getActiveRootId());
  });

  async function _createNew(type, parentId) {
    const label   = type === 'file' ? 'archivo' : 'carpeta';
    const name    = await Modal.prompt(`Nombre del nuevo ${label}:`);
    if (!name || !name.trim()) return;
    try {
      await DB.create(type, name.trim(), parentId);
      await refresh();
      _expandFolder(parentId);
    } catch (err) {
      await Modal.notice(err.message);
    }
  }

  /**
   * Abre un modal con un <select> de carpetas para elegir el destino,
   * y mueve la entrada seleccionada.
   */
  async function _moveEntry(target) {
    const all = await DB.getAll();

    // Construir lista de carpetas destino válidas (excluir el propio nodo y su padre actual)
    const idToEntry = new Map(all.map(e => [e.id, e]));

    const rootId = Projects.getActiveRootId();
    function fullPath(id) {
      if (!id || id === rootId) return '/ (raíz)';
      const e = idToEntry.get(id);
      if (!e) return '?';
      const parent = e.parentId && e.parentId !== rootId ? fullPath(e.parentId) + ' / ' : '/ ';
      return parent + e.name;
    }

    // Recoger carpetas del proyecto activo, excluyendo el propio nodo
    const activeProjectId = Projects.getActive().id;
    const folders = all.filter(e =>
      e.type === 'folder' &&
      e.projectId === activeProjectId &&
      e.id !== target.id &&
      e.id !== target.parentId   // excluir padre actual (ya está ahí)
    );

    // Ordenar por ruta completa
    folders.sort((a, b) => fullPath(a.id).localeCompare(fullPath(b.id)));

    const newParentId = await Modal.select(
      `Mover "${target.name}" a…`,
      folders.map(f => ({ value: f.id, label: fullPath(f.id) }))
    );
    if (!newParentId) return;

    try {
      await DB.move(target.id, newParentId);
      await refresh();
    } catch (err) {
      await Modal.notice(`Error: ${err.message}`);
    }
  }

  function _expandFolder(folderId) {
    if (folderId === Projects.getActiveRootId()) return;
    const node = container.querySelector(`.tree-node[data-id="${folderId}"]`);
    if (!node || node.classList.contains('open')) return;
    node.click();
  }

  // ── API pública ──────────────────────────────────────────────

  /**
   * Re-renderiza el árbol completo desde la raíz.
   */
  async function refresh() {
    const rootId = Projects.getActiveRootId();
    const tree = document.createDocumentFragment();
    await _renderChildren(rootId, tree, 0);
    if (rootId === Projects.getActiveRootId()) container.replaceChildren(tree);
  }

  /**
   * Registra el callback que se ejecuta al abrir un archivo.
   * @param {Function} cb  fn(entry)
   */
  function onOpenFile(cb) {
    _onOpenFile = cb;
  }

  /**
   * Quita la selección visual de todos los nodos del árbol.
   */
  function deselect() {
    container.querySelectorAll('.tree-node.selected')
      .forEach(n => n.classList.remove('selected'));
  }

  // Clic en espacio vacío del sidebar → quitar selección
  container.addEventListener('click', (e) => {
    if (!e.target.closest('.tree-node')) deselect();
  });

  /**
   * Expande recursivamente todas las carpetas del árbol.
   */
  async function expandAll() {
    async function _expand(parentEl) {
      const nodes = parentEl.querySelectorAll('.tree-node.is-folder');
      for (const node of nodes) {
        if (node.classList.contains('open')) continue;
        node.classList.add('open');
        node.querySelector('.node-icon').innerHTML = _icon('folder', true);
        const childrenEl = node.nextElementSibling;
        if (!childrenEl || !childrenEl.dataset.parentId) continue;
        const parentId = childrenEl.dataset.parentId;
        if (!childrenEl.dataset.loaded) {
          await _renderChildren(parentId, childrenEl, _levelOf(node));
          childrenEl.dataset.loaded = 'true';
        }
        childrenEl.style.display = '';
      }
    }
    await _expand(container);
  }

  /**
   * Colapsa todas las carpetas visibles del árbol.
   */
  function collapseAll() {
    container.querySelectorAll('.tree-node.is-folder.open').forEach(node => {
      node.classList.remove('open');
      node.querySelector('.node-icon').innerHTML = _icon('folder', false);
      const childrenEl = node.nextElementSibling;
      if (childrenEl && childrenEl.dataset.parentId) childrenEl.style.display = 'none';
    });
  }

  /** Devuelve el nivel de indentación de un nodo a partir de su paddingLeft */
  function _levelOf(node) {
    const pl = parseInt(node.style.paddingLeft) || 8;
    return Math.round((pl - 8) / 16);
  }

  document.getElementById('btn-expand-all').addEventListener('click', expandAll);
  document.getElementById('btn-collapse-all').addEventListener('click', collapseAll);

  return { refresh, onOpenFile, deselect, expandAll, collapseAll };
})();
