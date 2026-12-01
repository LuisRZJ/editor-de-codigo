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
  let _mode    = 'prompt';

  function _open(title, defaultValue, mode, options = []) {
    if (_resolve) _close(null);
    _mode = mode;
    titleEl.textContent = title;

    inputEl.style.display  = mode === 'prompt' ? '' : 'none';
    selectEl.style.display = mode === 'select' ? '' : 'none';
    btnCancel.hidden = mode === 'notice';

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
    notice:  (title)                    => _open(title, '',           'notice'),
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

    const _open = new Map();
    let   _activeId   = null;
    let _blocking = false;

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
      _scheduleSave(slot);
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

    function _updateSaveLabel(slot) {
      const dirty = slot.model.getVersionId() !== slot.savedVersion;
      const label = slot.tab.querySelector('.tab__label');
      label.textContent = (slot.saveError ? '⚠ ' : dirty ? '● ' : '') + slot.entry.name;
      slot.tab.title = slot.saveError ? `Error al guardar: ${slot.saveError.message}` : dirty ? 'Cambios pendientes' : '';
    }

    function _scheduleSave(slot) {
      clearTimeout(slot.saveTimer);
      _updateSaveLabel(slot);
      slot.saveTimer = setTimeout(() => {
        _flushSlot(slot).catch(err => console.error('Error al guardar el archivo:', err));
      }, 600);
    }

    async function _flushSlot(slot) {
      clearTimeout(slot.saveTimer);
      while (_open.get(slot.entry.id) === slot && slot.model.getVersionId() !== slot.savedVersion) {
        if (!slot.saving) {
          const version = slot.model.getVersionId();
          slot.saving = DB.saveContent(slot.entry.id, slot.model.getValue())
            .then(() => {
              slot.savedVersion = version;
              slot.saveError = null;
            }, err => {
              slot.saveError = err;
              throw new Error(`No se pudo guardar «${slot.entry.name}». ${err.message}`, { cause: err });
            })
            .finally(() => {
              slot.saving = null;
              if (_open.get(slot.entry.id) === slot) _updateSaveLabel(slot);
            });
        }
        await slot.saving;
      }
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
      closeBtn.addEventListener('click', async e => {
        e.stopPropagation();
        if (_blocking) return;
        try {
          await closeTab(entry.id);
        } catch (err) {
          await Modal.notice(err.message);
        }
      });

      tab.append(label, closeBtn);
      tab.addEventListener('click', () => activateTab(entry.id));
      tabsContainer.appendChild(tab);
      return tab;
    }

    // ── API pública ───────────────────────────────────────────

    function openFile(entry) {
      if (_blocking) return;
      if (_open.has(entry.id)) { activateTab(entry.id); return; }

      if (ProjectFiles.binary(entry)) {
        const tab = _createTab(entry);
        _open.set(entry.id, { tab, entry, type: 'binary' });
        activateTab(entry.id);
        return;
      }

      const uri   = monaco.Uri.parse('inmemory://' + entry.id);
      const model = monaco.editor.getModel(uri)
        || monaco.editor.createModel(entry.content || '', _detectLanguage(entry.name), uri);

      const tab = _createTab(entry);
      _open.set(entry.id, { tab, model, entry, viewState: null, type: 'file', savedVersion: model.getVersionId() });
      activateTab(entry.id);
    }

    function _renderBinaryViewer(entry) {
      const { mime, base64 } = ProjectFiles.binary(entry);
      const isImage = mime?.startsWith('image/');
      imgPreviewEl.hidden = !isImage;
      imgPreviewEl.removeAttribute('src');
      imgPreviewEl.alt = entry.name;
      const size = Math.floor(base64.replace(/=+$/, '').length * 0.75);
      const sizeLabel = size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(2)} MB`;
      imgInfoEl.textContent = `${entry.name}  ·  ${isImage ? sizeLabel : `Archivo binario · ${sizeLabel}`}`;
      imgPreviewEl.onload = null;
      if (isImage) {
        imgPreviewEl.onload = () => {
          imgInfoEl.textContent = `${entry.name}  ·  ${imgPreviewEl.naturalWidth}×${imgPreviewEl.naturalHeight} px  ·  ${sizeLabel}`;
        };
        imgPreviewEl.src = `data:${mime};base64,${base64}`;
      }
    }

    function _updateRunBtn(id) {
      const slot = _open.get(id);
      if (!slot || slot.type !== 'file') { btnRun.classList.add('hidden'); return; }
      btnRun.classList.toggle('hidden', !Runner.isDocument(slot.entry));
    }

    function activateTab(id) {
      if (_blocking || _activeId === id) return;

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
      } else if (slot.type === 'binary') {
        monacoEl.classList.add('hidden');
        previewEl.classList.add('hidden');
        imageViewer.classList.remove('hidden');
        _renderBinaryViewer(slot.entry);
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

    async function closeTab(id) {
      const slot = _open.get(id);
      if (slot?.type === 'file') await _flushSlot(slot);
      _discardTab(id);
    }

    function _discardTab(id) {
      const slot = _open.get(id);
      if (!slot) return;

      const wasActive = _activeId === id;
      if (wasActive) {
        _activeId = null;
        if (isTouch) _updateTouchUI(null);
      }
      _open.delete(id);
      slot.tab.remove();

      if (slot.type === 'file') {
        const attached = _editor.getModel() === slot.model;
        if (attached) _editor.setModel(null);
        clearTimeout(slot.saveTimer);
        slot.model.dispose();
        _discardTab('preview:' + id);
      } else if (slot.type === 'preview') {
        slot.iframe.remove();
      }

      if (wasActive && !_activeId) {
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

    function closeDeleted(ids) {
      const deleted = new Set(ids);
      for (const [id, slot] of _open) {
        if (deleted.has(id) || (slot.type === 'preview' && deleted.has(slot.sourceId))) _discardTab(id);
      }
      if (!_activeId && _open.size) activateTab([..._open.keys()].at(-1));
    }

    function updateEntry(entry) {
      const slot = _open.get(entry.id);
      if (!slot) return;
      slot.entry = entry;
      if (slot.type === 'file') {
        monaco.editor.setModelLanguage(slot.model, _detectLanguage(entry.name));
        _updateSaveLabel(slot);
      } else {
        slot.tab.querySelector('.tab__label').textContent = entry.name;
        if (_activeId === entry.id) _renderBinaryViewer(entry);
      }
      if (_activeId === entry.id) _updateRunBtn(entry.id);
    }

    function showPreview(slot, entry, preview) {
      slot.sourceId = entry.id;
      slot.preview = preview;
      slot.tab.querySelector('.tab__label').textContent = '▶ ' + entry.name;
      slot.iframe.srcdoc = preview.srcdoc;
    }

    async function runPreview(sourceId) {
      const sourceSlot = _open.get(sourceId);
      if (sourceSlot?.type !== 'file' || _blocking) return;

      const { entry, preview } = await withSavedFiles(async () => {
        const entry = await DB.getEntry(sourceId);
        return { entry, preview: await Runner.prepare(entry) };
      });
      if (_open.get(sourceId) !== sourceSlot) return;

      const prevId = 'preview:' + sourceId;
      let slot = _open.get(prevId);
      if (!slot) {
        const tab = _createTab({ id: prevId, name: entry.name }, true);
        const iframe = document.createElement('iframe');
        iframe.className = 'preview-frame';
        iframe.title = 'Vista previa del proyecto';
        iframe.referrerPolicy = 'no-referrer';
        iframe.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock');
        slot = { tab, iframe, type: 'preview' };
        _open.set(prevId, slot);
        previewEl.appendChild(iframe);
      }
      showPreview(slot, entry, preview);
      activateTab(prevId);
    }

    btnRun.addEventListener('click', async () => {
      try {
        if (_activeId) await runPreview(_activeId);
      } catch (err) {
        await Modal.notice(err.message);
      }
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
        if (_blocking) return;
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

    return { openFile, closeDeleted, closeAll, withSavedFiles, forceSaveAll, handlePreviewMessage, updateEntry, getFontSize, setFontSize };

    async function setFontSize(size) {
      const newSize = Math.max(8, Math.min(30, parseInt(size) || 14));
      DB.setSetting('fontSize', newSize).catch(err => {
        console.error("Error al persistir el tamaño de fuente en IndexedDB:", err);
      });
      _editor.updateOptions({ fontSize: newSize });
    }

    async function handlePreviewMessage(event) {
      const { data, origin, source, ports } = event;
      if (origin !== 'null' || !['preview-resource', 'preview-navigate'].includes(data?.type) ||
          typeof data.token !== 'string') return;
      const slot = [..._open.values()].find(slot => slot.type === 'preview' && source === slot.iframe.contentWindow);
      if (!slot || data.token !== slot.preview?.token) return;

      if (data.type === 'preview-resource') {
        if (!ports[0]) return;
        try {
          ports[0].postMessage(Runner.resource(slot.preview.project, data.href, data.method));
        } catch {
          ports[0].postMessage({ status: 500, body: null });
        } finally {
          ports[0].close();
        }
        return;
      }

      if (_blocking || _open.get(_activeId) !== slot) return;

      try {
        const next = await withSavedFiles(async () => {
          const target = Runner.resolveRelativeEntry(slot.preview.project, data.href);
          const entry = target ? await DB.getEntry(target.id) : null;
          return Runner.isDocument(entry) ? { entry, preview: await Runner.prepare(entry) } : null;
        });
        if (next && _open.get(_activeId) === slot) showPreview(slot, next.entry, next.preview);
      } catch (err) {
        await Modal.notice(err.message);
      }
    }

    async function forceSaveAll() {
      const files = [..._open.values()].filter(slot => slot.type === 'file');
      const results = await Promise.allSettled(files.map(_flushSlot));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    }

    async function withSavedFiles(action) {
      if (_blocking) throw new Error('Espera a que termine la operación en curso.');
      _blocking = true;
      const { readOnly, domReadOnly } = _editor.getRawOptions();
      _editor.updateOptions({ readOnly: true, domReadOnly: true });
      try {
        await forceSaveAll();
        return await action();
      } finally {
        _blocking = false;
        _editor.updateOptions({ readOnly: !!readOnly, domReadOnly: !!domReadOnly });
      }
    }

    function closeAll() {
      _activeId = null;
      _editor.setModel(null);
      for (const slot of _open.values()) {
        slot.tab.remove();
        clearTimeout(slot.saveTimer);
        if (slot.type === 'file' && slot.model) slot.model.dispose();
        if (slot.type === 'preview' && slot.iframe) slot.iframe.remove();
      }
      _open.clear();
      monacoEl.classList.add('hidden');
      previewEl.classList.add('hidden');
      imageViewer.classList.add('hidden');
      previewEl.innerHTML = '';
      placeholder.classList.remove('hidden');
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

      const relativePath = files[0].webkitRelativePath;
      const folderName = relativePath?.includes('/') ? relativePath.split('/')[0] : '';
      const option = folderName ? await Modal.select(`¿Cómo deseas importar la carpeta "${folderName}"?`, [
        { value: 'current', label: 'Agregar al proyecto actual' },
        { value: 'new', label: 'Importar como un proyecto nuevo' },
      ]) : 'current';
      if (!option) return;

      const rootId = Projects.getActiveRootId();
      try {
        const imported = [];
        for (const file of files) {
          const path = (file.webkitRelativePath || file.name).split('/');
          if (option === 'new') path.shift();
          imported.push({ path, ...await ProjectFiles.read(file) });
        }
        if (option === 'new') await Projects.create(folderName, imported);
        else {
          await DB.importFiles(rootId, imported);
          if (rootId === Projects.getActiveRootId()) await FileTree.refresh();
        }
      } catch (err) {
        await Modal.notice(`No se pudo importar: ${err.message}`);
      }
    });
  })();

  /* ------ Evento: entrada eliminada desde el árbol ------ */
  document.addEventListener('entry-deleted', (e) => {
    Editor.closeDeleted(e.detail.ids);
  });
  document.addEventListener('entry-renamed', e => Editor.updateEntry(e.detail));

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
    try {
      await Projects.create(name.trim());
    } catch (err) {
      await Modal.notice(err.message);
    }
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
      await Modal.notice(`Error: ${err.message}`);
    }
  });

  document.getElementById('btn-project-download').addEventListener('click', async () => {
    const active = Projects.getActive();
    if (!active) {
      await Modal.confirm("No hay ningún proyecto activo para descargar.");
      return;
    }

    try {
      const entries = await Editor.withSavedFiles(() => DB.getAllByProject(active.id));
      const { byPath } = ProjectFiles.paths(entries, active.id);
      if (!byPath.size) {
        await Modal.notice('El proyecto está vacío.');
        return;
      }

      const zip = new JSZip();
      for (const [path, entry] of byPath) {
        if (entry.type === 'folder') {
          zip.folder(path);
        } else {
          const binary = ProjectFiles.binary(entry);
          if (binary) zip.file(path, ProjectFiles.bytes(binary.base64));
          else zip.file(path, entry.content || '');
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
      await Modal.notice(`Ocurrió un error al generar la descarga: ${err.message}`);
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

  window.addEventListener('message', Editor.handlePreviewMessage);
});
