/**
 * settings.js — panel de ajustes y estadísticas de almacenamiento
 *
 * Información real que puede obtenerse:
 *  - navigator.storage.estimate() → bytes usados / cuota total de la origin
 *    (incluye IDB, Cache API, localStorage, etc.)
 *    En Chrome también expone usageDetails.indexedDB para el desglose de IDB.
 *  - Por proyecto: suma TextEncoder().encode(content).length de cada archivo
 *    → tamaño real en bytes UTF-8 del contenido guardado.
 *    Nota: el espacio real de IDB es mayor (metadatos, índices B-tree del motor).
 *
 * Depende de: DB, Projects
 * Expone: Settings (objeto global)
 */
const Settings = (() => {
  const overlay = document.getElementById('settings-overlay');
  const body    = document.getElementById('settings-body');

  // ── Formateo ─────────────────────────────────────────────────

  function _fmt(bytes) {
    if (bytes === 0 || bytes == null) return '0 B';
    if (bytes < 1024)           return `${bytes} B`;
    if (bytes < 1024 * 1024)    return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 ** 3)      return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }

  function _pct(used, total) {
    if (!total || !used) return 0;
    return Math.min(100, (used / total) * 100);
  }

  function _pctColor(pct) {
    if (pct > 90) return 'var(--danger)';
    if (pct > 70) return '#d4a017';
    return 'var(--accent)';
  }

  function _esc(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // ── Recolección de datos ──────────────────────────────────────

  async function _collectStats() {
    const enc = new TextEncoder();

    // Estimación real del navegador (bytes usados / cuota de la origin)
    let estimate = { usage: null, quota: null };
    if (navigator.storage && navigator.storage.estimate) {
      estimate = await navigator.storage.estimate();
    }

    const projects = await DB.getProjects();

    const projectStats = await Promise.all(projects.map(async (proj) => {
      const entries = await DB.getAllByProject(proj.id);
      let fileCount   = 0;
      let folderCount = 0;  // carpetas reales (excluye la raíz virtual)
      let contentBytes = 0;

      for (const e of entries) {
        if (e.type === 'file') {
          fileCount++;
          if (e.content) contentBytes += enc.encode(e.content).length;
        } else if (e.parentId !== null) {
          // parentId === null → es la carpeta raíz virtual, no contar
          folderCount++;
        }
      }
      return { ...proj, fileCount, folderCount, contentBytes };
    }));

    const totalContent = projectStats.reduce((s, p) => s + p.contentBytes, 0);
    const totalFiles   = projectStats.reduce((s, p) => s + p.fileCount, 0);
    const totalFolders = projectStats.reduce((s, p) => s + p.folderCount, 0);

    return { estimate, projectStats, totalContent, totalFiles, totalFolders };
  }

  // ── Renderizado ───────────────────────────────────────────────

  function _progressBar(pct, color) {
    const rounded = pct.toFixed(1);
    return `
      <div class="s-progress" role="progressbar" aria-valuenow="${rounded}" aria-valuemin="0" aria-valuemax="100">
        <div class="s-progress__fill" style="width:${rounded}%;background:${color}"></div>
      </div>`;
  }

  async function _render() {
    body.innerHTML = '<p class="s-loading">Calculando…</p>';

    let stats;
    try {
      stats = await _collectStats();
    } catch (err) {
      body.innerHTML = `<p class="s-error">Error al obtener datos: ${_esc(err.message)}</p>`;
      return;
    }

    const { estimate, projectStats, totalContent, totalFiles, totalFolders } = stats;
    const activeId = Projects.getActive()?.id;

    // ── Sección almacenamiento ──
    const hasEstimate   = estimate.usage != null && estimate.quota != null && estimate.quota > 0;
    const usedPct       = hasEstimate ? _pct(estimate.usage, estimate.quota) : 0;
    const usedColor     = _pctColor(usedPct);
    const idbBytes      = estimate.usageDetails?.indexedDB; // Chrome-only, puede ser undefined
    const freeBytes     = hasEstimate ? estimate.quota - estimate.usage : null;

    const storageSection = hasEstimate ? `
      <div class="s-storage-nums">
        <span class="s-value">${_fmt(estimate.usage)}</span>
        <span class="s-sep"> usados de </span>
        <span class="s-quota">${_fmt(estimate.quota)}</span>
        <span class="s-pct"> · ${usedPct.toFixed(1)}%</span>
      </div>
      ${_progressBar(usedPct, usedColor)}
      <div class="s-detail-grid">
        <div class="s-detail-item">
          <span class="s-detail-label">Libre</span>
          <span class="s-detail-value" style="color:var(--accent)">${_fmt(freeBytes)}</span>
        </div>
        ${idbBytes != null ? `
        <div class="s-detail-item">
          <span class="s-detail-label">IndexedDB</span>
          <span class="s-detail-value">${_fmt(idbBytes)}</span>
        </div>` : ''}
        <div class="s-detail-item">
          <span class="s-detail-label">Contenido archivos</span>
          <span class="s-detail-value">${_fmt(totalContent)}</span>
        </div>
      </div>
    ` : `
      <p class="s-note s-note--warn">
        El navegador no expone estimaciones de almacenamiento en este contexto.
      </p>
      <div class="s-detail-grid">
        <div class="s-detail-item">
          <span class="s-detail-label">Contenido archivos (calculado)</span>
          <span class="s-detail-value">${_fmt(totalContent)}</span>
        </div>
      </div>
    `;

    // ── Filas de proyectos ──
    const rows = projectStats.map(p => {
      const isActive  = p.id === activeId;
      const pct       = totalContent > 0 ? _pct(p.contentBytes, totalContent) : 0;
      const barColor  = isActive ? 'var(--accent)' : 'var(--text-muted)';
      return `
        <tr class="s-row${isActive ? ' s-row--active' : ''}">
          <td class="s-cell s-cell--name" title="${_esc(p.name)}">
            ${isActive ? '<span class="s-active-dot"></span>' : ''}${_esc(p.name)}
          </td>
          <td class="s-cell s-cell--num">${p.fileCount}</td>
          <td class="s-cell s-cell--num">${p.folderCount}</td>
          <td class="s-cell s-cell--size">
            <div class="s-inline">
              <span>${_fmt(p.contentBytes)}</span>
              <div class="s-mini-bar"><div class="s-mini-bar__fill" style="width:${pct.toFixed(1)}%;background:${barColor}"></div></div>
            </div>
          </td>
        </tr>`;
    }).join('');

    body.innerHTML = `
      <section class="s-section">
        <h3 class="s-section__title">Apariencia</h3>
        <div class="s-control-group">
          <label class="s-control-label" for="select-theme">Tema de la interfaz</label>
          <select class="s-select-control" id="select-theme">
            <option value="dark">🌙 Oscuro</option>
            <option value="light">☀️ Claro</option>
            <option value="auto">💻 Automático (Sistema)</option>
          </select>
        </div>
        <div class="s-control-group" style="margin-top: 14px;">
          <label class="s-control-label" for="input-font-size">Tamaño de letra del editor (px)</label>
          <input class="s-select-control" type="number" id="input-font-size" min="8" max="30" step="1" />
        </div>
      </section>

      <section class="s-section">
        <h3 class="s-section__title">Almacenamiento del origen</h3>
        ${storageSection}
        <p class="s-footnote">
          El almacenamiento del origen incluye IndexedDB, localStorage y caché del navegador.
          El espacio real de IndexedDB es mayor que el contenido de los archivos
          debido a metadatos e índices internos.
        </p>
      </section>

      <section class="s-section">
        <h3 class="s-section__title">Copia de Seguridad en la Nube</h3>
        <p class="s-footnote" style="margin-bottom: 12px; margin-top: -6px;">
          Respalda tus proyectos, archivos y configuraciones en la nube de forma segura. El volcado se cifra de forma local con AES-GCM usando tu contraseña antes de ser enviado. Las credenciales de GitHub se administran de manera segura en el servidor.
        </p>

        <div class="s-control-group" style="margin-top: 10px;">
          <label class="s-control-label" for="backup-password">Contraseña de Seguridad</label>
          <input class="s-select-control" type="password" id="backup-password" placeholder="Ingresa la contraseña del respaldo" autocomplete="off" />
        </div>

        <div class="s-backup-actions" style="margin-top: 16px; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; gap: 8px;">
            <button class="s-refresh-btn" id="btn-backup-test" type="button" style="margin:0; flex: 1; background: var(--text-muted); color: var(--bg);">
              🧪 Validar Conexión
            </button>
          </div>
          <div style="display: flex; gap: 8px;">
            <button class="s-refresh-btn" id="btn-backup-export" type="button" style="margin:0; flex: 1; background: var(--accent); color: white;">
              ☁️ Respaldar en Nube
            </button>
            <button class="s-refresh-btn" id="btn-backup-import" type="button" style="margin:0; flex: 1; background: var(--accent); color: white;">
              📥 Restaurar desde Nube
            </button>
          </div>
          <p id="backup-status-msg" class="s-footnote" style="margin-top: 6px; text-align: center; font-weight: 500; min-height: 18px;"></p>
        </div>
      </section>

      <section class="s-section">
        <h3 class="s-section__title">Proyectos · ${projectStats.length}</h3>
        <div class="s-table-wrap">
          <table class="s-table">
            <thead>
              <tr>
                <th class="s-th s-th--name">Proyecto</th>
                <th class="s-th s-th--num" title="Archivos">Archivos</th>
                <th class="s-th s-th--num" title="Carpetas">Carpetas</th>
                <th class="s-th s-th--size">Contenido</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
            <tfoot>
              <tr class="s-row s-row--total">
                <td class="s-cell">Total</td>
                <td class="s-cell s-cell--num">${totalFiles}</td>
                <td class="s-cell s-cell--num">${totalFolders}</td>
                <td class="s-cell s-cell--size">${_fmt(totalContent)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <button class="s-refresh-btn" id="btn-settings-refresh" type="button">
        ↺ Actualizar
      </button>
    `;

    // Sincronizar select de tema con la preferencia actual
    const themeSelect = document.getElementById('select-theme');
    if (themeSelect) {
      let currentTheme = 'auto';
      try {
        currentTheme = window.Theme ? await Theme.get() : await DB.getSetting('theme', 'auto');
      } catch (err) {
        console.error("Error al obtener el tema:", err);
      }
      themeSelect.value = currentTheme;

      themeSelect.onchange = async (e) => {
        const val = e.target.value;
        try {
          await DB.setSetting('theme', val);
        } catch (err) {
          console.error("Error al guardar tema en IndexedDB:", err);
        }
        if (window.Theme) {
          await Theme.apply(val);
        }
      };
    }

    // Sincronizar input de tamaño de fuente con la preferencia actual
    const fontSizeInput = document.getElementById('input-font-size');
    if (fontSizeInput) {
      let currentSize = 14;
      try {
        currentSize = window.Editor ? await Editor.getFontSize() : await DB.getSetting('fontSize', 14);
      } catch (err) {
        console.error("Error al obtener tamaño de fuente:", err);
      }
      fontSizeInput.value = currentSize;

      fontSizeInput.oninput = async (e) => {
        const val = parseInt(e.target.value, 10);
        if (isNaN(val)) return;
        try {
          await DB.setSetting('fontSize', val);
        } catch (err) {
          console.error("Error al guardar tamaño de fuente en IndexedDB:", err);
        }
        if (window.Editor && typeof Editor.setFontSize === 'function') {
          await Editor.setFontSize(val);
        }
      };
    }

    // ── Respaldo en la Nube (GitHub) ──────────────────────────
    const backupPassword = document.getElementById('backup-password');
    const statusMsg = document.getElementById('backup-status-msg');

    if (backupPassword) {
      backupPassword.value = await DB.getSetting('backupPassword') || '';
      backupPassword.addEventListener('change', async (e) => {
        try {
          await DB.setSetting('backupPassword', e.target.value);
        } catch (err) {
          console.error("Error al guardar contraseña de respaldo en IndexedDB:", err);
        }
      });
    }

    function _showStatus(msg, color) {
      if (statusMsg) {
        statusMsg.textContent = msg;
        statusMsg.style.color = color;
      }
    }

    // Manejar Validar Conexión
    const btnTest = document.getElementById('btn-backup-test');
    if (btnTest) {
      btnTest.addEventListener('click', async () => {
        const password = backupPassword.value;

        if (!password) {
          _showStatus("Ingresa la contraseña de seguridad.", "var(--danger)");
          return;
        }

        _showStatus("Validando contraseña y conexión a GitHub...", "var(--text-muted)");
        try {
          await GitHubSync.testCredentials(password);
          _showStatus("¡Conexión y contraseña validadas con éxito!", "var(--accent)");
        } catch (err) {
          _showStatus(`Error: ${err.message}`, "var(--danger)");
        }
      });
    }

    // Manejar Respaldar en Nube
    const btnExport = document.getElementById('btn-backup-export');
    if (btnExport) {
      btnExport.addEventListener('click', async () => {
        const password = backupPassword.value;

        if (!password) {
          _showStatus("Ingresa la contraseña de seguridad.", "var(--danger)");
          return;
        }

        _showStatus("Preparando volcado de base de datos...", "var(--text-muted)");
        try {
          const dump = await DB.exportDatabase();

          _showStatus("Cifrando datos con AES-GCM...", "var(--text-muted)");
          const encrypted = await BackupCrypto.encrypt(dump, password);

          _showStatus("Buscando respaldo anterior en GitHub...", "var(--text-muted)");
          const existing = await GitHubSync.getBackupFile(password);
          const sha = existing ? existing.sha : null;

          _showStatus("Subiendo archivo de respaldo cifrado...", "var(--text-muted)");
          await GitHubSync.saveBackupFile(password, encrypted, sha);

          _showStatus("¡Copia de seguridad cifrada guardada en GitHub con éxito!", "var(--accent)");
        } catch (err) {
          _showStatus(`Error en respaldo: ${err.message}`, "var(--danger)");
        }
      });
    }

    // Manejar Restaurar desde Nube
    const btnImport = document.getElementById('btn-backup-import');
    if (btnImport) {
      btnImport.addEventListener('click', async () => {
        const password = backupPassword.value;

        if (!password) {
          _showStatus("Ingresa la contraseña de seguridad.", "var(--danger)");
          return;
        }

        const confirmRestore = await Modal.confirm("¿Restaurar desde la nube? Se sobreescribirán todos los proyectos y archivos locales.");
        if (!confirmRestore) return;

        _showStatus("Descargando archivo de respaldo de GitHub...", "var(--text-muted)");
        try {
          const resFile = await GitHubSync.getBackupFile(password);
          console.log("Respuesta de GitHubSync.getBackupFile obtenida:", resFile);
          if (!resFile) {
            _showStatus("No se encontró ningún respaldo 'backup.enc' en el repositorio.", "var(--danger)");
            return;
          }

          _showStatus("Descifrando datos...", "var(--text-muted)");
          console.log("Intentando descifrar el contenido con la contraseña...");
          const decrypted = await BackupCrypto.decrypt(resFile.content, password);
          console.log("Contenido descifrado con éxito (primeros 100 caracteres):", decrypted.slice(0, 100));

          _showStatus("Escribiendo datos en IndexedDB...", "var(--text-muted)");
          await DB.importDatabase(decrypted);

          _showStatus("¡Restauración exitosa! Recargando aplicación...", "var(--accent)");
          setTimeout(() => {
            window.location.reload();
          }, 1500);

        } catch (err) {
          console.error("Error detallado durante la restauración:", err);
          _showStatus(`Error en restauración: ${err.message}. Verifica la contraseña.`, "var(--danger)");
        }
      });
    }

    document.getElementById('btn-settings-refresh')
      .addEventListener('click', _render, { once: true });
  }

  // ── API pública ───────────────────────────────────────────────

  function open() {
    overlay.classList.remove('hidden');
    _render();
  }

  function close() {
    overlay.classList.add('hidden');
  }

  // Cerrar con botón o clic fuera del panel
  document.getElementById('btn-settings-close').addEventListener('click', close);
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });

  // Abrir desde el botón de la topbar
  document.getElementById('btn-settings').addEventListener('click', open);

  return { open, close };
})();
