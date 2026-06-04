/**
 * app.js — lógica principal del editor
 *
 * Responsabilidades:
 *  - Modal (prompt / confirm)
 *  - Gestión de pestañas y editores
 *  - Autoguardado en IndexedDB
 *  - Redimensionado del sidebar
 *  - Bootstrap de la aplicación
 */

/* ================================================================
   THEME — gestor global de apariencia (Claro / Oscuro / Automático)
   ================================================================ */
const Theme = (() => {
  async function get() {
    try {
      return await DB.getSetting('theme', 'auto');
    } catch (err) {
      console.error("Error al obtener tema de IndexedDB:", err);
      return 'auto';
    }
  }

  async function apply(themeName) {
    let theme;
    try {
      theme = themeName || await get();
      DB.setSetting('theme', theme).catch(err => {
        console.error("Error al persistir tema en IndexedDB:", err);
      });
    } catch (err) {
      console.error("Error en apply de Theme:", err);
      theme = themeName || 'auto';
    }

    let activeTheme = theme;
    if (theme === 'auto') {
      const prefersLight = window.matchMedia('(prefers-color-scheme: light)').matches;
      activeTheme = prefersLight ? 'light' : 'dark';
    }

    if (activeTheme === 'light') {
      document.body.classList.add('theme-light');
      if (window.monaco) {
        monaco.editor.setTheme('vs');
      }
    } else {
      document.body.classList.remove('theme-light');
      if (window.monaco) {
        monaco.editor.setTheme('vs-dark');
      }
    }
  }

  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', async () => {
    if (await get() === 'auto') {
      await apply('auto');
    }
  });

  // Inicializar lo antes posible desde el almacén asíncrono
  get().then(theme => apply(theme)).catch(err => {
    console.error("Error al inicializar el tema:", err);
    apply('auto');
  });

  return { get, apply };
})();
window.Theme = Theme;

/* ================================================================
   MODAL — utilidad global de diálogos
   ================================================================ */
const Modal = (() => {
  const overlay  = document.getElementById('modal-overlay');
  const titleEl  = document.getElementById('modal-title');
  const inputEl  = document.getElementById('modal-input');
  const btnOk    = document.getElementById('modal-confirm');
  const btnCancel= document.getElementById('modal-cancel');

  // <select> dinámico para el modo 'select'
  const selectEl = document.createElement('select');
  selectEl.className = 'modal__select';
  selectEl.style.display = 'none';
  inputEl.insertAdjacentElement('afterend', selectEl);

  let _resolve = null;
  let _mode    = 'prompt'; // 'prompt' | 'confirm' | 'select'

  function _open(title, defaultValue, mode, options = []) {
    _mode = mode;
    titleEl.textContent = title;

    inputEl.style.display  = mode === 'prompt' ? '' : 'none';
    selectEl.style.display = mode === 'select' ? '' : 'none';

    if (mode === 'prompt') {
      inputEl.value = defaultValue || '';
      inputEl.focus();
      inputEl.select();
    } else if (mode === 'select') {
      selectEl.innerHTML = '';
      options.forEach(({ value, label }) => {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        selectEl.appendChild(opt);
      });
      selectEl.focus();
    } else {
      btnOk.focus();
    }

    overlay.classList.remove('hidden');
    return new Promise(res => (_resolve = res));
  }

  function _close(value) {
    overlay.classList.add('hidden');
    if (_resolve) { _resolve(value); _resolve = null; }
  }

  btnOk.addEventListener('click', () => {
    if (_mode === 'prompt')  _close(inputEl.value);
    else if (_mode === 'select') _close(selectEl.value);
    else _close(true);
  });
  btnCancel.addEventListener('click', () => _close(null));

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  _close(inputEl.value);
    if (e.key === 'Escape') _close(null);
  });

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) _close(null);
  });

  return {
    prompt:  (title, defaultValue = '') => _open(title, defaultValue, 'prompt'),
    confirm: (title)                    => _open(title, '',           'confirm'),
    select:  (title, options)           => _open(title, '',           'select', options),
  };
})();


/* ================================================================
   EDITOR — gestión de pestañas (Monaco Editor)
   ================================================================ */
// Se inicializa dentro del callback de Monaco (ver BOOTSTRAP)
let Editor;


/* ================================================================
   RESIZER — drag para redimensionar el sidebar
   ================================================================ */
(() => {
  const resizer  = document.getElementById('resizer');
  const sidebar  = document.querySelector('.sidebar');
  let dragging   = false;
  let startX     = 0;
  let startWidth = 0;

  // Manejadores comunes de arrastre
  function startDrag(clientX) {
    dragging   = true;
    startX     = clientX;
    startWidth = sidebar.offsetWidth;
    resizer.classList.add('dragging');
    document.body.style.cursor    = 'col-resize';
    document.body.style.userSelect = 'none';
  }

  function moveDrag(clientX) {
    if (!dragging) return;
    const delta    = clientX - startX;
    const newWidth = Math.min(480, Math.max(120, startWidth + delta));
    sidebar.style.width = `${newWidth}px`;
  }

  function stopDrag() {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('dragging');
    document.body.style.cursor     = '';
    document.body.style.userSelect = '';
  }

  // Eventos de Mouse
  resizer.addEventListener('mousedown', (e) => startDrag(e.clientX));
  document.addEventListener('mousemove', (e) => moveDrag(e.clientX));
  document.addEventListener('mouseup', stopDrag);

  // Eventos de Touch (Soporte táctil para tablets)
  resizer.addEventListener('touchstart', (e) => {
    if (e.touches.length > 0) {
      startDrag(e.touches[0].clientX);
    }
  }, { passive: true });
  
  document.addEventListener('touchmove', (e) => {
    if (dragging && e.touches.length > 0) {
      moveDrag(e.touches[0].clientX);
    }
  }, { passive: true });

  document.addEventListener('touchend', stopDrag);
  document.addEventListener('touchcancel', stopDrag);
})();


/* ================================================================
   BOOTSTRAP — carga Monaco y arranca la app
   ================================================================ */
require.config({
  paths: { vs: 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.44.0/min/vs' }
});

require(['vs/editor/editor.main'], async function () {

  // Obtener tamaño de fuente inicial desde la base de datos de manera asíncrona
  let initialFontSize = 14;
  try {
    initialFontSize = await DB.getSetting('fontSize', 14);
  } catch (err) {
    console.error("Error al obtener tamaño de fuente inicial de IndexedDB:", err);
  }

  /* ------ Inicializar Editor con Monaco ------ */
  Editor = (() => {
    const tabsContainer  = document.getElementById('tabs-container');
    const monacoEl       = document.getElementById('monaco-container');
    const previewEl      = document.getElementById('preview-container');
    const imageViewer    = document.getElementById('image-viewer');
    const placeholder    = document.getElementById('editor-placeholder');
    const imgPreviewEl   = document.getElementById('img-preview');
    const imgInfoEl      = document.getElementById('img-info');
    const btnRun         = document.getElementById('btn-run');

    // fileId → { tab, model|iframe, entry, viewState, type: 'file'|'preview' }
    const _open       = new Map();
    const _saveTimers = new Map();
    let   _activeId   = null;

    // Variables de responsividad móvil y touch
    const isTouch = 'ontouchstart' in window;
    const btnEditMode = document.getElementById('btn-edit-mode');
    const fabIcon = document.getElementById('fab-icon');
    let isEditingMode = false;

    function _updateTouchUI(id) {
      if (!isTouch || !btnEditMode || !fabIcon) return;
      const slot = _open.get(id);
      if (slot && slot.type === 'file') {
        btnEditMode.classList.remove('hidden');
        btnEditMode.style.display = 'flex';
        
        isEditingMode = false;
        _editor.updateOptions({ readOnly: true, domReadOnly: true });
        fabIcon.textContent = '✏️';
        btnEditMode.classList.remove('editing');
      } else {
        btnEditMode.classList.add('hidden');
        btnEditMode.style.display = 'none';
      }
    }

    async function getFontSize() {
      try {
        return await DB.getSetting('fontSize', 14);
      } catch (err) {
        console.error("Error al obtener tamaño de fuente de IndexedDB:", err);
        return 14;
      }
    }

    // ── Crear instancia Monaco ────────────────────────────────
    const _editor = monaco.editor.create(monacoEl, {
      value:                '',
      language:             'plaintext',
      theme:                document.body.classList.contains('theme-light') ? 'vs' : 'vs-dark',
      automaticLayout:      true,
      fontSize:             initialFontSize,
      lineHeight:           22,
      fontFamily:           "'JetBrains Mono', 'Fira Code', Consolas, monospace",
      fontLigatures:        true,
      minimap:              { enabled: false },
      scrollBeyondLastLine: false,
      renderWhitespace:     'selection',
      tabSize:              2,
      wordWrap:             'off',
      smoothScrolling:      true,
      cursorBlinking:       'smooth',
    });

    // Escuchar cambios en el modelo activo
    _editor.onDidChangeModelContent(() => {
      if (!_activeId) return;
      const slot = _open.get(_activeId);
      if (!slot || slot.type !== 'file') return;
      const label = slot.tab.querySelector('.tab__label');
      if (!label.textContent.startsWith('● ')) {
        label.textContent = '● ' + slot.entry.name;
      }
      _scheduleSave(_activeId);
    });

    // ── Utilidades ────────────────────────────────────────────
    function _detectLanguage(name) {
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      const map = {
        // Web
        html: 'html',  htm: 'html',
        css: 'css',    scss: 'scss',  sass: 'scss',  less: 'less',
        js: 'javascript',  mjs: 'javascript',  cjs: 'javascript',
        ts: 'typescript',  tsx: 'typescript',  jsx: 'javascript',
        // Data / config
        json: 'json',  jsonc: 'json',
        xml: 'xml',    svg: 'xml',
        yaml: 'yaml',  yml: 'yaml',
        toml: 'ini',   ini: 'ini',   env: 'ini',
        // Docs
        md: 'markdown',  mdx: 'markdown',
        // Backend / scripts
        py: 'python',
        rb: 'ruby',
        php: 'php',
        java: 'java',
        kt: 'kotlin',
        cs: 'csharp',
        cpp: 'cpp',  cc: 'cpp',  cxx: 'cpp',
        c: 'c',      h: 'c',    hpp: 'cpp',
        go: 'go',
        rs: 'rust',
        swift: 'swift',
        sh: 'shell',   bash: 'shell',  zsh: 'shell',
        ps1: 'powershell',
        sql: 'sql',
        r: 'r',
        lua: 'lua',
        dart: 'dart',
        // Plantillas
        vue: 'html',
        astro: 'html',
        // Texto plano
        txt: 'plaintext',  log: 'plaintext',
      };
      return map[ext] || 'plaintext';
    }

    const _IMAGE_EXTS = new Set(['png','jpg','jpeg','gif','webp','bmp','ico','avif','tiff','tif']);
    function _isImage(name) {
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      return _IMAGE_EXTS.has(ext);
    }

    function _scheduleSave(id) {
      if (_saveTimers.has(id)) clearTimeout(_saveTimers.get(id));
      _saveTimers.set(id, setTimeout(async () => {
        const slot = _open.get(id);
        if (!slot) return;
        await DB.saveContent(id, slot.model.getValue());
        _saveTimers.delete(id);
        // Quitar indicador de modificado
        const label = slot.tab.querySelector('.tab__label');
        if (label.textContent.startsWith('● ')) {
          label.textContent = slot.entry.name;
        }
      }, 600));
    }

    function _createTab(entry, isPreview = false) {
      const tab = document.createElement('div');
      tab.className  = isPreview ? 'tab tab--preview' : 'tab';
      tab.dataset.id = entry.id;

      const label = document.createElement('span');
      label.className   = 'tab__label';
      label.textContent = entry.name;

      const closeBtn = document.createElement('button');
      closeBtn.className   = 'tab__close';
      closeBtn.title       = 'Cerrar';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeTab(entry.id); });

      tab.append(label, closeBtn);
      tab.addEventListener('click', () => activateTab(entry.id));
      tabsContainer.appendChild(tab);
      return tab;
    }

    // ── API pública ───────────────────────────────────────────

    function openFile(entry) {
      if (_open.has(entry.id)) { activateTab(entry.id); return; }

      if (_isImage(entry.name)) {
        const tab = _createTab(entry);
        _open.set(entry.id, { tab, entry, type: 'image' });
        activateTab(entry.id);
        return;
      }

      const uri   = monaco.Uri.parse('inmemory://' + entry.id);
      const model = monaco.editor.getModel(uri)
        || monaco.editor.createModel(entry.content || '', _detectLanguage(entry.name), uri);

      const tab = _createTab(entry);
      _open.set(entry.id, { tab, model, entry, viewState: null, type: 'file' });
      activateTab(entry.id);
    }

    function _renderImageViewer(entry) {
      const src = entry.content || '';
      imgPreviewEl.src = src;
      imgPreviewEl.alt = entry.name;
      imgInfoEl.textContent = entry.name;
      imgPreviewEl.onload = () => {
        let sizeStr = '';
        if (src.startsWith('data:') && src.includes(',')) {
          const bytes = Math.round(src.split(',')[1].length * 0.75);
          sizeStr = bytes < 1024       ? `${bytes} B`
                  : bytes < 1048576    ? `${(bytes/1024).toFixed(1)} KB`
                  : `${(bytes/1048576).toFixed(2)} MB`;
        }
        imgInfoEl.textContent =
          `${entry.name}  ·  ${imgPreviewEl.naturalWidth}×${imgPreviewEl.naturalHeight} px` +
          (sizeStr ? `  ·  ${sizeStr}` : '');
      };
    }

    function _updateRunBtn(id) {
      const slot = _open.get(id);
      if (!slot || slot.type !== 'file') { btnRun.classList.add('hidden'); return; }
      const ext = slot.entry.name.includes('.') ? slot.entry.name.split('.').pop().toLowerCase() : '';
      (ext === 'html' || ext === 'svg') ? btnRun.classList.remove('hidden') : btnRun.classList.add('hidden');
    }

    function activateTab(id) {
      if (_activeId === id) return;

      // Guardar estado de vista del editor anterior (sólo para pestañas de archivo)
      if (_activeId) {
        const prev = _open.get(_activeId);
        if (prev && prev.type === 'file') prev.viewState = _editor.saveViewState();
      }

      _activeId = id;
      tabsContainer.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      const slot = _open.get(id);
      if (!slot) return;
      slot.tab.classList.add('active');
      placeholder.classList.add('hidden');

      if (slot.type === 'preview') {
        monacoEl.classList.add('hidden');
        imageViewer.classList.add('hidden');
        previewEl.classList.remove('hidden');
        // Mostrar sólo el iframe de esta pestaña
        previewEl.querySelectorAll('.preview-frame').forEach(f => f.style.display = 'none');
        slot.iframe.style.display = 'block';
        btnRun.classList.add('hidden');
      } else if (slot.type === 'image') {
        monacoEl.classList.add('hidden');
        previewEl.classList.add('hidden');
        imageViewer.classList.remove('hidden');
        _renderImageViewer(slot.entry);
        btnRun.classList.add('hidden');
      } else {
        previewEl.classList.add('hidden');
        imageViewer.classList.add('hidden');
        monacoEl.classList.remove('hidden');
        _editor.setModel(slot.model);
        if (slot.viewState) _editor.restoreViewState(slot.viewState);
        
        if (isTouch) {
          _updateTouchUI(id);
        } else {
          _editor.updateOptions({ readOnly: false, domReadOnly: false });
          _editor.focus();
        }
        _updateRunBtn(id);
      }
    }

    function closeTab(id) {
      const slot = _open.get(id);
      if (!slot) return;
      
      if (isTouch && _activeId === id) {
        _updateTouchUI(null);
      }

      if (slot.type === 'file') {
        // Guardar inmediatamente si hay cambios pendientes
        if (_saveTimers.has(id)) {
          clearTimeout(_saveTimers.get(id));
          DB.saveContent(id, slot.model.getValue());
          _saveTimers.delete(id);
        }
        slot.model.dispose();
        // Cerrar vista previa asociada si existe
        const prevId = 'preview:' + id;
        if (_open.has(prevId)) closeTab(prevId);
      } else if (slot.type === 'preview') {
        // Pestaña de vista previa: limpiar y quitar el iframe
        slot.iframe.srcdoc = '';
        slot.iframe.remove();
      }
      // type 'image': nada extra que liberar

      slot.tab.remove();
      _open.delete(id);

      if (_activeId === id) {
        _activeId = null;
        const remaining = [..._open.keys()];
        if (remaining.length) {
          activateTab(remaining[remaining.length - 1]);
        } else {
          monacoEl.classList.add('hidden');
          previewEl.classList.add('hidden');
          imageViewer.classList.add('hidden');
          placeholder.classList.remove('hidden');
          FileTree.deselect();
          btnRun.classList.add('hidden');
        }
      }
    }

    function closeByIdPrefix(deletedId) {
      for (const id of [..._open.keys()]) {
        const slot = _open.get(id);
        if (id === deletedId || id.startsWith(deletedId) ||
            (slot && slot.type === 'preview' && slot.sourceId === deletedId)) {
          closeTab(id);
        }
      }
    }

    async function runPreview(sourceId) {
      const sourceSlot = _open.get(sourceId);
      if (!sourceSlot || sourceSlot.type !== 'file') return;

      // 1. Forzar el guardado inmediato en IndexedDB
      await forceSaveAll();

      const prevId = 'preview:' + sourceId;
      const ext = sourceSlot.entry.name.includes('.')
        ? sourceSlot.entry.name.split('.').pop().toLowerCase() : '';

      const useSW = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
      
      let iframeSrc = '';
      let iframeSrcdoc = '';

      if (useSW && ext !== 'svg') {
        const relativePath = await Runner.getPath(sourceId);
        const projectId = Projects.getActive().id;
        iframeSrc = `/preview-sandboxed/${projectId}/${relativePath}`;
      } else {
        const liveContent = sourceSlot.model.getValue();
        const liveEntry   = { ...sourceSlot.entry, content: liveContent };
        iframeSrcdoc = (ext === 'svg') ? liveContent : await Runner.buildSrcdoc(liveEntry);
      }

      if (_open.has(prevId)) {
        const slot = _open.get(prevId);
        if (useSW && ext !== 'svg') {
          slot.iframe.removeAttribute('srcdoc');
          slot.iframe.src = iframeSrc;
        } else {
          slot.iframe.removeAttribute('src');
          slot.iframe.srcdoc = iframeSrcdoc;
        }
        activateTab(prevId);
        return;
      }

      const tab    = _createTab({ id: prevId, name: '▶ ' + sourceSlot.entry.name }, true);
      const iframe = document.createElement('iframe');
      iframe.className = 'preview-frame';
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-pointer-lock');
      
      if (useSW && ext !== 'svg') {
        iframe.src = iframeSrc;
      } else {
        iframe.srcdoc = iframeSrcdoc;
      }
      
      previewEl.appendChild(iframe);

      _open.set(prevId, { tab, iframe, entry: sourceSlot.entry, type: 'preview', sourceId });
      activateTab(prevId);
    }

    btnRun.addEventListener('click', () => {
      if (_activeId) runPreview(_activeId);
    });

    // ── Drag & drop de pestañas ───────────────────────────────
    (() => {
      let dragSrc = null;

      tabsContainer.addEventListener('mousedown', (e) => {
        const tab = e.target.closest('.tab');
        if (!tab || e.target.classList.contains('tab__close')) return;
        e.preventDefault(); // evita la selección de texto al arrastrar
        dragSrc = tab;
        tab.classList.add('tab--dragging');

        const startX   = e.clientX;
        let   dragging = false;
        let   ghost    = null;

        function onMove(ev) {
          if (!dragging && Math.abs(ev.clientX - startX) > 4) {
            dragging = true;
            ghost = tab.cloneNode(true);
            ghost.id = '';
            ghost.classList.add('tab--ghost');
            ghost.style.width = tab.offsetWidth + 'px';
            document.body.appendChild(ghost);
          }
          if (!dragging) return;

          ghost.style.left = (ev.clientX - ghost.offsetWidth / 2) + 'px';
          ghost.style.top  = tab.getBoundingClientRect().top + 'px';

          // Encontrar la pestaña bajo el cursor
          ghost.style.pointerEvents = 'none';
          const under = document.elementFromPoint(ev.clientX, ev.clientY);
          ghost.style.pointerEvents = '';
          const target = under && under.closest('.tab');
          if (target && target !== dragSrc) {
            const rect   = target.getBoundingClientRect();
            const after  = ev.clientX > rect.left + rect.width / 2;
            tabsContainer.insertBefore(dragSrc, after ? target.nextSibling : target);
          }
        }

        function onUp() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup',   onUp);
          tab.classList.remove('tab--dragging');
          if (ghost) { ghost.remove(); ghost = null; }
          dragSrc = null;
        }

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup',   onUp);
      });
    })();

    // Vincular evento clic del FAB para modo edición/lectura
    if (isTouch && btnEditMode && fabIcon) {
      btnEditMode.addEventListener('click', () => {
        if (!_activeId) return;
        const slot = _open.get(_activeId);
        if (!slot || slot.type !== 'file') return;

        isEditingMode = !isEditingMode;
        if (isEditingMode) {
          _editor.updateOptions({ readOnly: false, domReadOnly: false });
          fabIcon.textContent = '✔️';
          btnEditMode.classList.add('editing');
          _editor.focus();
        } else {
          _editor.updateOptions({ readOnly: true, domReadOnly: true });
          fabIcon.textContent = '✏️';
          btnEditMode.classList.remove('editing');
          if (document.activeElement) document.activeElement.blur();
        }
      });
    }

    return { openFile, activateTab, closeTab, closeByIdPrefix, closeAll, forceSaveAll, navigatePreview, getFontSize, setFontSize };

    async function setFontSize(size) {
      const newSize = Math.max(8, Math.min(30, parseInt(size) || 14));
      DB.setSetting('fontSize', newSize).catch(err => {
        console.error("Error al persistir el tamaño de fuente en IndexedDB:", err);
      });
      _editor.updateOptions({ fontSize: newSize });
    }

    async function navigatePreview(previewId, targetEntry) {
      const slot = _open.get(previewId);
      if (!slot || slot.type !== 'preview') return;

      await forceSaveAll();

      const ext = targetEntry.name.includes('.')
        ? targetEntry.name.split('.').pop().toLowerCase() : '';

      const useSW = !!(navigator.serviceWorker && navigator.serviceWorker.controller);

      if (useSW && ext !== 'svg') {
        const relativePath = await Runner.getPath(targetEntry.id);
        const projectId = Projects.getActive().id;
        slot.iframe.removeAttribute('srcdoc');
        slot.iframe.src = `/preview-sandboxed/${projectId}/${relativePath}`;
      } else {
        const liveEntry = { ...targetEntry };
        const openSlot = _open.get(targetEntry.id);
        if (openSlot && openSlot.type === 'file') {
          liveEntry.content = openSlot.model.getValue();
        } else {
          const dbEntry = await DB.getEntry(targetEntry.id);
          liveEntry.content = dbEntry ? dbEntry.content : '';
        }
        const srcdoc = (ext === 'svg') ? liveEntry.content : await Runner.buildSrcdoc(liveEntry);
        slot.iframe.removeAttribute('src');
        slot.iframe.srcdoc = srcdoc;
      }

      slot.sourceId = targetEntry.id;
      slot.tab.querySelector('.tab__label').textContent = '▶ ' + targetEntry.name;
    }

    async function forceSaveAll() {
      const promises = [];
      for (const [id, timer] of _saveTimers) {
        clearTimeout(timer);
        _saveTimers.delete(id);
        const slot = _open.get(id);
        if (slot && slot.type === 'file') {
          const p = DB.saveContent(id, slot.model.getValue()).then(() => {
            const label = slot.tab.querySelector('.tab__label');
            if (label.textContent.startsWith('● ')) {
              label.textContent = slot.entry.name;
            }
          });
          promises.push(p);
        }
      }
      await Promise.all(promises);
    }

    function closeAll() {
      // Close all tabs and reset editor state
      for (const [id, slot] of _open) {
        slot.tab.remove();
        if (slot.type === 'file' && slot.model) slot.model.dispose();
        if (slot.type === 'preview' && slot.iframe) slot.iframe.remove();
      }
      _open.clear();
      _saveTimers.forEach(t => clearTimeout(t));
      _saveTimers.clear();
      _activeId = null;
      _editor.setModel(null);
      monacoEl.classList.add('hidden');
      previewEl.classList.add('hidden');
      imageViewer.classList.add('hidden');
      previewEl.innerHTML = '';
      placeholder.style.display = '';
      btnRun.classList.add('hidden');
      if (isTouch) {
        _updateTouchUI(null);
      }
    }
  })();
  window.Editor = Editor;

  // Sincronizar el gestor de temas con Monaco ya cargado
  try {
    await Theme.apply();
  } catch (err) {
    console.error("Error al aplicar tema en la inicialización de Monaco:", err);
  }

  /* ------ Importar archivos al proyecto ------ */
  (() => {
    const importInput = document.getElementById('file-importer');
    
    document.getElementById('btn-import').addEventListener('click', async () => {
      const type = await Modal.select('¿Qué deseas importar?', [
        { value: 'files', label: '📄 Archivos individuales' },
        { value: 'folder', label: '📂 Carpeta entera' }
      ]);
      if (!type) return;
      
      if (type === 'folder') {
        importInput.webkitdirectory = true;
        importInput.setAttribute('webkitdirectory', '');
      } else {
        importInput.webkitdirectory = false;
        importInput.removeAttribute('webkitdirectory');
      }
      importInput.click();
    });

    importInput.addEventListener('change', async () => {
      const files = [...importInput.files];
      importInput.value = '';
      if (!files.length) return;
      
      const relativePathSample = files[0].webkitRelativePath || '';
      const isFolderImport = relativePathSample.includes('/');
      let folderName = '';
      if (isFolderImport) {
        folderName = relativePathSample.split('/')[0];
      }

      let importOption = 'current';
      if (isFolderImport) {
        importOption = await Modal.select(`¿Cómo deseas importar la carpeta "${folderName}"?`, [
          { value: 'current', label: '📥 Agregar al proyecto actual' },
          { value: 'new', label: '🆕 Importar como un proyecto nuevo' }
        ]);
        if (!importOption) return;
      }

      let rootId;
      if (importOption === 'new') {
        const newProject = await Projects.create(folderName);
        rootId = 'root-' + newProject.id;
      } else {
        rootId = Projects.getActiveRootId();
      }

      const IMG = new Set(['png','jpg','jpeg','gif','webp','bmp','ico','avif','tiff','tif']);
      const createdFolders = new Map();

      for (const file of files) {
        const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
        
        let parentId = rootId;
        let relativePath = file.webkitRelativePath || '';
        
        if (isFolderImport && relativePath.includes('/')) {
          if (importOption === 'new') {
            const firstSlashIdx = relativePath.indexOf('/');
            relativePath = relativePath.slice(firstSlashIdx + 1);
          }
          
          if (relativePath.includes('/')) {
            const parts = relativePath.split('/');
            parts.pop(); // Quitar nombre de archivo
            
            let currentParentId = rootId;
            let currentPathAccum = '';
            
            for (const folderName of parts) {
              currentPathAccum = currentPathAccum ? `${currentPathAccum}/${folderName}` : folderName;
              
              if (createdFolders.has(currentPathAccum)) {
                currentParentId = createdFolders.get(currentPathAccum);
              } else {
                const children = await DB.getChildren(currentParentId);
                const existingFolder = children.find(c => c.type === 'folder' && c.name === folderName);
                
                if (existingFolder) {
                  currentParentId = existingFolder.id;
                } else {
                  const newFolder = await DB.create('folder', folderName, currentParentId);
                  currentParentId = newFolder.id;
                }
                createdFolders.set(currentPathAccum, currentParentId);
              }
            }
            parentId = currentParentId;
          }
        }

        const content = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload  = () => res(fr.result);
          fr.onerror = () => rej(fr.error);
          IMG.has(ext) ? fr.readAsDataURL(file) : fr.readAsText(file);
        });
        
        await DB.create('file', file.name, parentId, content);
      }
      await FileTree.refresh();
    });
  })();

  /* ------ Evento: entrada eliminada desde el árbol ------ */
  document.addEventListener('entry-deleted', (e) => {
    Editor.closeByIdPrefix(e.detail.id);
  });

  /* ------ Evento: proyecto cambiado ------ */
  document.addEventListener('project-changed', async () => {
    Editor.closeAll();
    await FileTree.refresh();
  });

  /* ------ Botones de gestión de proyectos ------ */
  document.getElementById('btn-project-name').addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('project-dropdown').classList.toggle('hidden');
  });

  document.addEventListener('click', () => {
    document.getElementById('project-dropdown').classList.add('hidden');
  });

  document.getElementById('btn-project-new').addEventListener('click', async () => {
    const name = await Modal.prompt('Nombre del nuevo proyecto:');
    if (!name || !name.trim()) return;
    await Projects.create(name.trim());
    await FileTree.refresh();
  });

  document.getElementById('btn-project-rename').addEventListener('click', async () => {
    const active  = Projects.getActive();
    const newName = await Modal.prompt(`Renombrar proyecto "${active.name}":`, active.name);
    if (!newName || !newName.trim()) return;
    await Projects.rename(active.id, newName.trim());
  });

  document.getElementById('btn-project-delete').addEventListener('click', async () => {
    const active = Projects.getActive();
    const ok     = await Modal.confirm(`¿Eliminar el proyecto "${active.name}" y todos sus archivos? Esta acción no se puede deshacer.`);
    if (!ok) return;
    try {
      await Projects.remove(active.id);
    } catch (err) {
      await Modal.confirm(`Error: ${err.message}`);
    }
  });

  document.getElementById('btn-project-download').addEventListener('click', async () => {
    const active = Projects.getActive();
    if (!active) {
      await Modal.confirm("No hay ningún proyecto activo para descargar.");
      return;
    }

    try {
      // 1. Obtener todas las entradas del proyecto activo
      const entries = await DB.getAllByProject(active.id);
      if (!entries.length) {
        await Modal.confirm("El proyecto está vacío.");
        return;
      }

      // 2. Crear mapa para resolver parentId rápidamente
      const entriesMap = new Map(entries.map(e => [e.id, e]));
      const rootId = 'root-' + active.id;

      // Función recursiva para obtener la ruta completa del archivo/carpeta
      function getFullPath(id) {
        if (!id || id === rootId) return '';
        const e = entriesMap.get(id);
        if (!e) return '';
        const parent = getFullPath(e.parentId);
        return parent ? `${parent}/${e.name}` : e.name;
      }

      // 3. Inicializar JSZip
      const zip = new JSZip();
      const foldersCreated = new Set();

      for (const entry of entries) {
        // Ignorar la raíz virtual
        if (entry.id === rootId) continue;

        const path = getFullPath(entry.id);
        if (!path) continue;

        if (entry.type === 'folder') {
          // Agregar carpeta al zip si no se ha creado antes
          if (!foldersCreated.has(path)) {
            zip.folder(path);
            foldersCreated.add(path);
          }
        } else if (entry.type === 'file') {
          // Es un archivo, verificar si es una imagen codificada como DataURL
          if (entry.content && entry.content.startsWith('data:')) {
            try {
              // Extraer el base64 de la imagen
              const base64Data = entry.content.split(',')[1];
              zip.file(path, base64Data, { base64: true });
            } catch (err) {
              console.error(`Error al empaquetar imagen ${entry.name}:`, err);
              zip.file(path, entry.content || '');
            }
          } else {
            // Guardar como texto normal
            zip.file(path, entry.content || '');
          }
        }
      }

      // 4. Generar el archivo comprimido y descargarlo
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const downloadUrl = URL.createObjectURL(zipBlob);
      const downloadLink = document.createElement('a');
      downloadLink.href = downloadUrl;
      downloadLink.download = `${active.name.replace(/[\s\t\n/]+/g, '_')}.zip`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      
      // Limpieza
      document.body.removeChild(downloadLink);
      URL.revokeObjectURL(downloadUrl);

    } catch (err) {
      console.error("Error al generar descarga en ZIP:", err);
      await Modal.confirm(`Ocurrió un error al generar la descarga: ${err.message}`);
    }
  });

  /* ------ Eventos de Responsividad Móvil (Sidebar Cajón) ------ */
  const btnMenu = document.getElementById('btn-menu');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const sidebar = document.querySelector('.sidebar');

  if (btnMenu && sidebar && sidebarBackdrop) {
    btnMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      sidebar.classList.toggle('sidebar--open');
      sidebarBackdrop.classList.toggle('hidden');
    });

    sidebarBackdrop.addEventListener('click', () => {
      sidebar.classList.remove('sidebar--open');
      sidebarBackdrop.classList.add('hidden');
    });
  }

  function closeSidebarMobile() {
    if (window.innerWidth <= 768 && sidebar && sidebarBackdrop) {
      sidebar.classList.remove('sidebar--open');
      sidebarBackdrop.classList.add('hidden');
    }
  }

  /* ------ Conectar árbol → editor y renderizar ------ */
  FileTree.onOpenFile((entry) => {
    Editor.openFile(entry);
    closeSidebarMobile();
  });
  await Projects.init();
  await FileTree.refresh();

  /* ------ Registro de Service Worker para previsualización ------ */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then(reg => console.log('Service Worker de previsualización registrado:', reg.scope))
      .catch(err => console.error('Error al registrar Service Worker:', err));
  }

  /* ------ Escucha de navegación por fallback en iframe ------ */
  window.addEventListener('message', async (e) => {
    if (e.data && e.data.type === 'preview-navigate') {
      const { href, sourceId } = e.data;
      try {
        const targetEntry = await Runner.resolveRelativeEntry(sourceId, href);
        if (targetEntry) {
          await Editor.navigatePreview('preview:' + sourceId, targetEntry);
        } else {
          console.warn('[Editor] No se pudo resolver la ruta relativa de navegación:', href);
        }
      } catch (err) {
        console.error('[Editor] Error navegando por fallback:', err);
      }
    }
  });
});
