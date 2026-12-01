/**
 * projects.js — capa de negocio para el sistema de proyectos.
 *
 * Expone:
 *   Projects.init()               → inicializa, carga el proyecto activo
 *   Projects.getActive()          → { id, name, … } proyecto activo
 *   Projects.getActiveRootId()    → 'root-{id}'
 *   Projects.setActive(id)        → cambia proyecto activo (dispara 'project-changed')
 *   Projects.create(name)         → crea proyecto y lo activa
 *   Projects.rename(id, name)     → renombra proyecto
 *   Projects.remove(id)           → elimina proyecto (guarda si hay ≥2)
 *   Projects.list()               → array de proyectos ordenado por nombre
 */
const Projects = (() => {
  let _active  = null; // { id, name, createdAt, updatedAt }

  // ── Helpers UI ───────────────────────────────────────────────

  function _renderSelector(projects) {
    const nameBtn  = document.getElementById('btn-project-name');
    const dropdown = document.getElementById('project-dropdown');
    if (!nameBtn || !dropdown) return;

    nameBtn.textContent = '▾ ' + _active.name;

    dropdown.innerHTML = '';
    projects.forEach(p => {
      const item = document.createElement('div');
      item.className = 'project-dropdown__item' + (p.id === _active.id ? ' active' : '');
      item.textContent = p.name;
      item.dataset.id  = p.id;
      item.addEventListener('click', async () => {
        dropdown.classList.add('hidden');
        try {
          await setActive(p.id);
        } catch (err) {
          await Modal.notice(err.message);
        }
      });
      dropdown.appendChild(item);
    });
  }

  // ── Lógica interna ───────────────────────────────────────────

  async function _setActive(id, projectsList) {
    const projects = projectsList || await DB.getProjects();
    const proj = projects.find(p => p.id === id);
    if (!proj) throw new Error('El proyecto seleccionado ya no existe.');
    _active = proj;
    DB.setSetting('activeProjectId', id).catch(err => {
      console.error("Error al guardar el proyecto activo:", err);
    });
    _renderSelector(projects);
    document.dispatchEvent(new CustomEvent('project-changed', { detail: { project: proj } }));
  }

  // ── API pública ───────────────────────────────────────────────

  async function init() {
    let projects = [];
    try {
      projects = await DB.getProjects();
    } catch (err) {
      console.error("Error al obtener proyectos de IndexedDB:", err);
    }

    if (!projects || !projects.length) {
      try {
        const p = await DB.createProject('Mi Proyecto');
        projects = [p];
      } catch (err) {
        console.error("Error al crear proyecto por defecto en IndexedDB:", err);
        projects = [{ id: 'fallback-proj', name: 'Mi Proyecto' }];
      }
    }

    let savedId = null;
    try {
      savedId = await DB.getSetting('activeProjectId');
    } catch (err) {
      console.error("Error al obtener activeProjectId de IndexedDB:", err);
    }

    _active = projects.find(p => p.id === savedId) || projects[0];

    try {
      await DB.setSetting('activeProjectId', _active.id);
    } catch (err) {
      console.error("Error al guardar activeProjectId en IndexedDB:", err);
    }

    _renderSelector(projects);
    return _active;
  }

  function getActive()       { return _active; }
  function getActiveRootId() { return 'root-' + _active.id; }

  async function setActive(id) {
    if (id !== _active.id) await Editor.withSavedFiles(() => _setActive(id));
  }

  function create(name, files) {
    return Editor.withSavedFiles(async () => {
      const proj = await DB.createProject(name.trim(), files);
      await _setActive(proj.id);
      return proj;
    });
  }

  async function rename(id, newName) {
    const proj = await DB.renameProject(id, newName.trim());
    if (_active.id === id) {
      _active = proj;
      const projects = await DB.getProjects();
      _renderSelector(projects);
    }
    return proj;
  }

  function remove(id) {
    return Editor.withSavedFiles(async () => {
      const projects = await DB.getProjects();
      if (projects.length <= 1) throw new Error('No se puede eliminar el único proyecto.');
      await DB.removeProject(id);
      const remaining = projects.filter(p => p.id !== id);
      if (_active.id === id) await _setActive(remaining[0].id, remaining);
      else _renderSelector(remaining);
    });
  }

  async function list() {
    return DB.getProjects();
  }

  return { init, getActive, getActiveRootId, setActive, create, rename, remove, list };
})();
