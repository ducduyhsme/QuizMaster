// ============================================
// GroupsUI - Quiz Group Management & Modals
// ============================================

const GroupsUI = (() => {
  let cachedGroups = [];

  async function loadGroups() {
    try {
      const res = await fetch('/api/groups');
      const data = await Utils.parseJsonResponse(res);
      if (!res.ok) throw new Error(data.error || 'Failed to load groups');
      cachedGroups = Array.isArray(data) ? data : [];
    } catch (e) {
      console.warn('Error loading groups:', e);
      cachedGroups = [];
    }
    return cachedGroups;
  }

  function getGroups() {
    return cachedGroups;
  }

  function setGroups(list) {
    cachedGroups = Array.isArray(list) ? list : [];
  }

  function getGroupsForMode(mode = 'all') {
    if (!mode || mode === 'all') return cachedGroups;
    return cachedGroups.filter(g => g.mode === 'all' || g.mode === mode);
  }

  function getModeBadgeHTML(mode) {
    if (mode === 'question') {
      return `<span class="group-mode-badge mode-question">${I18n.t('groups.badgeQuestion')}</span>`;
    }
    if (mode === 'vocabulary') {
      return `<span class="group-mode-badge mode-vocab">${I18n.t('groups.badgeVocab')}</span>`;
    }
    return `<span class="group-mode-badge mode-all">${I18n.t('groups.badgeAll')}</span>`;
  }

  function getCollapsedMap() {
    try {
      const raw = localStorage.getItem('quizmaster-collapsed-groups');
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function isCollapsed(scopeKey, groupId) {
    const map = getCollapsedMap();
    return Boolean(map[`${scopeKey}:${groupId}`]);
  }

  function toggleCollapse(scopeKey, groupId) {
    const map = getCollapsedMap();
    const key = `${scopeKey}:${groupId}`;
    const nextState = !map[key];
    map[key] = nextState;
    try {
      localStorage.setItem('quizmaster-collapsed-groups', JSON.stringify(map));
    } catch (e) {}

    const cardEl = document.getElementById(`${scopeKey}-group-card-${groupId}`);
    if (cardEl) {
      cardEl.classList.toggle('collapsed', nextState);
    }
    const arrowEl = document.getElementById(`${scopeKey}-group-arrow-${groupId}`);
    if (arrowEl) {
      arrowEl.textContent = nextState ? '►' : '▼';
    }
  }

  function renderGroupSelectOptions(mode = 'all', selectedGroupId = null) {
    const validGroups = getGroupsForMode(mode);
    const selectedStr = selectedGroupId ? String(selectedGroupId) : '';
    let html = `<option value="" ${!selectedStr ? 'selected' : ''}>${I18n.t('groups.noGroupOption')}</option>`;
    validGroups.forEach(g => {
      html += `<option value="${g.id}" ${String(g.id) === selectedStr ? 'selected' : ''}>📁 ${Components.escapeHtml(g.name)}</option>`;
    });
    return html;
  }

  function invalidatePlayCache() {
    if (window.PlayerState) {
      PlayerState.cachedPlayQuizzes = null;
    }
  }

  function buildQuizChecklistHTML(quizzes, selectedSet, currentGroupId = null, modeFilter = 'all', searchTerm = '') {
    const q = searchTerm.toLowerCase().trim();
    const groupNameMap = new Map(cachedGroups.map(g => [Number(g.id), g.name]));

    const regularQuizzes = (quizzes || []).filter(item => {
      if (item.is_pinned === 1 || item.code === 'WRONG0' || item.code === 'WRONGQ0') return false;
      if (modeFilter !== 'all' && (item.quiz_type || 'question') !== modeFilter) return false;
      if (q && !(item.title || '').toLowerCase().includes(q) && !(item.code || '').includes(q)) return false;
      return true;
    });

    if (regularQuizzes.length === 0) {
      return `<div class="text-center text-muted" style="padding: 20px;">${I18n.t('groups.noQuizzesToAdd')}</div>`;
    }

    return regularQuizzes.map(item => {
      const checked = selectedSet.has(Number(item.id));
      const isVocab = item.quiz_type === 'vocabulary';
      const typeLabel = isVocab ? I18n.t('dashboard.typeVocab') : I18n.t('dashboard.typeQuestion');
      const otherGroupName = (item.group_id && Number(item.group_id) !== Number(currentGroupId))
        ? (item.group_name || groupNameMap.get(Number(item.group_id)) || '')
        : '';

      return `
        <label class="group-quiz-select-item ${checked ? 'selected' : ''}">
          <input type="checkbox" class="group-quiz-checkbox" value="${item.id}" ${checked ? 'checked' : ''}>
          <div class="group-quiz-select-info">
            <div class="group-quiz-select-title">${Components.escapeHtml(item.title)}</div>
            <div class="group-quiz-select-meta">
              <span class="quiz-type-badge" style="margin-left: 0;">${typeLabel}</span>
              <span>${item.question_count || 0} ${I18n.t('table.questions').toLowerCase()}</span>
              ${otherGroupName ? `<span class="group-other-tag">${I18n.t('groups.inOtherGroup', { name: Components.escapeHtml(otherGroupName) })}</span>` : ''}
            </div>
          </div>
        </label>
      `;
    }).join('');
  }

  function setupChecklistHandlers(containerId, quizzes, selectedSet, currentGroupId, getFilterState) {
    const listEl = document.getElementById(containerId);
    if (!listEl) return;

    const refreshList = () => {
      const { modeFilter, searchTerm } = getFilterState();
      listEl.innerHTML = buildQuizChecklistHTML(quizzes, selectedSet, currentGroupId, modeFilter, searchTerm);
      listEl.querySelectorAll('.group-quiz-checkbox').forEach(cb => {
        cb.addEventListener('change', (e) => {
          const id = Number(e.target.value);
          if (e.target.checked) selectedSet.add(id);
          else selectedSet.delete(id);
          e.target.closest('.group-quiz-select-item')?.classList.toggle('selected', e.target.checked);
        });
      });
    };

    refreshList();
    return refreshList;
  }

  async function openCreateGroupModal({ defaultMode = 'all', allQuizzes = null, onSaved = null } = {}) {
    let availableQuizzes = allQuizzes;
    if (!availableQuizzes) {
      try {
        const res = await fetch('/api/quizzes');
        const parsed = res.ok ? await Utils.parseJsonResponse(res) : [];
        availableQuizzes = Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        availableQuizzes = [];
      }
    }

    const selectedSet = new Set();
    let modalModeFilter = defaultMode === 'all' ? 'all' : defaultMode;
    let searchTerm = '';

    const body = `
      <div class="form-group">
        <label class="form-label">${I18n.t('groups.nameLabel')}</label>
        <input type="text" id="group-name-input" class="form-input" placeholder="${I18n.t('groups.namePlaceholder')}">
      </div>
      <div class="form-group">
        <label class="form-label">${I18n.t('groups.descLabel')}</label>
        <textarea id="group-desc-input" class="form-textarea" rows="2" placeholder="${I18n.t('groups.descPlaceholder')}"></textarea>
      </div>
      <div class="form-group">
        <label class="form-label">${I18n.t('groups.modeLabel')}</label>
        <select id="group-mode-select" class="form-select">
          <option value="all" ${defaultMode === 'all' ? 'selected' : ''}>${I18n.t('groups.modeAll')}</option>
          <option value="question" ${defaultMode === 'question' ? 'selected' : ''}>${I18n.t('groups.modeQuestion')}</option>
          <option value="vocabulary" ${defaultMode === 'vocabulary' ? 'selected' : ''}>${I18n.t('groups.modeVocab')}</option>
        </select>
      </div>
      <div class="form-group" style="margin-bottom: 0;">
        <label class="form-label">${I18n.t('groups.initialQuizzesLabel')}</label>
        <div class="group-checklist-toolbar">
          <input type="text" id="group-create-quiz-search" class="form-input" placeholder="${I18n.t('groups.searchQuizzes')}">
          <select id="group-create-quiz-filter" class="form-select" style="width: auto; min-width: 140px;">
            <option value="all" ${modalModeFilter === 'all' ? 'selected' : ''}>${I18n.t('groups.filterAll')}</option>
            <option value="question" ${modalModeFilter === 'question' ? 'selected' : ''}>${I18n.t('dashboard.typeQuestion')}</option>
            <option value="vocabulary" ${modalModeFilter === 'vocabulary' ? 'selected' : ''}>${I18n.t('dashboard.typeVocab')}</option>
          </select>
        </div>
        <div id="group-create-quiz-list" class="group-quiz-select-list"></div>
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" onclick="Components.closeModal()">${I18n.t('common.cancel')}</button>
      <button class="btn btn-primary" id="save-new-group-btn">💾 ${I18n.t('common.save')}</button>
    `;

    Components.showModal(I18n.t('groups.createTitle'), body, footer);
    const modalEl = document.getElementById('modal');
    if (modalEl) modalEl.classList.add('modal-wide');

    const refreshList = setupChecklistHandlers(
      'group-create-quiz-list',
      availableQuizzes,
      selectedSet,
      null,
      () => ({ modeFilter: modalModeFilter, searchTerm })
    );

    document.getElementById('group-create-quiz-search')?.addEventListener('input', (e) => {
      searchTerm = e.target.value || '';
      refreshList();
    });
    document.getElementById('group-create-quiz-filter')?.addEventListener('change', (e) => {
      modalModeFilter = e.target.value;
      refreshList();
    });

    setTimeout(() => document.getElementById('group-name-input')?.focus(), 100);

    document.getElementById('save-new-group-btn')?.addEventListener('click', async () => {
      const name = document.getElementById('group-name-input')?.value.trim();
      const description = document.getElementById('group-desc-input')?.value.trim() || '';
      const mode = document.getElementById('group-mode-select')?.value || 'all';
      if (!name) {
        Components.showToast(I18n.t('groups.nameRequired'), 'warning');
        document.getElementById('group-name-input')?.focus();
        return;
      }
      try {
        const res = await fetch('/api/groups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, description, mode, quizIds: Array.from(selectedSet) })
        });
        const data = await Utils.parseJsonResponse(res);
        if (!res.ok) throw new Error(data.error || I18n.t('common.error'));
        invalidatePlayCache();
        await loadGroups();
        Components.closeModal();
        Components.showToast(I18n.t('groups.created'), 'success');
        if (typeof onSaved === 'function') onSaved(data);
      } catch (err) {
        Components.showToast(err.message, 'error');
      }
    });
  }

  function openEditGroupModal(groupId, { onSaved = null } = {}) {
    const group = cachedGroups.find(g => Number(g.id) === Number(groupId));
    if (!group) return;

    const body = `
      <div class="form-group">
        <label class="form-label">${I18n.t('groups.nameLabel')}</label>
        <input type="text" id="edit-group-name-input" class="form-input" value="${Components.escapeHtml(group.name)}" placeholder="${I18n.t('groups.namePlaceholder')}">
      </div>
      <div class="form-group">
        <label class="form-label">${I18n.t('groups.descLabel')}</label>
        <textarea id="edit-group-desc-input" class="form-textarea" rows="2" placeholder="${I18n.t('groups.descPlaceholder')}">${Components.escapeHtml(group.description || '')}</textarea>
      </div>
      <div class="form-group" style="margin-bottom: 0;">
        <label class="form-label">${I18n.t('groups.modeLabel')}</label>
        <select id="edit-group-mode-select" class="form-select">
          <option value="all" ${group.mode === 'all' ? 'selected' : ''}>${I18n.t('groups.modeAll')}</option>
          <option value="question" ${group.mode === 'question' ? 'selected' : ''}>${I18n.t('groups.modeQuestion')}</option>
          <option value="vocabulary" ${group.mode === 'vocabulary' ? 'selected' : ''}>${I18n.t('groups.modeVocab')}</option>
        </select>
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" onclick="Components.closeModal()">${I18n.t('common.cancel')}</button>
      <button class="btn btn-primary" id="update-group-btn">💾 ${I18n.t('common.save')}</button>
    `;

    Components.showModal(I18n.t('groups.editTitle'), body, footer);
    setTimeout(() => document.getElementById('edit-group-name-input')?.focus(), 100);

    document.getElementById('update-group-btn')?.addEventListener('click', async () => {
      const name = document.getElementById('edit-group-name-input')?.value.trim();
      const description = document.getElementById('edit-group-desc-input')?.value.trim() || '';
      const mode = document.getElementById('edit-group-mode-select')?.value || 'all';
      if (!name) {
        Components.showToast(I18n.t('groups.nameRequired'), 'warning');
        document.getElementById('edit-group-name-input')?.focus();
        return;
      }
      try {
        const res = await fetch(`/api/groups/${groupId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, description, mode })
        });
        const data = await Utils.parseJsonResponse(res);
        if (!res.ok) throw new Error(data.error || I18n.t('common.error'));
        invalidatePlayCache();
        await loadGroups();
        Components.closeModal();
        Components.showToast(I18n.t('groups.updated'), 'success');
        if (typeof onSaved === 'function') onSaved(data);
      } catch (err) {
        Components.showToast(err.message, 'error');
      }
    });
  }

  function deleteGroup(groupId, { onDeleted = null } = {}) {
    const group = cachedGroups.find(g => Number(g.id) === Number(groupId));
    if (!group) return;

    Components.showConfirm(
      I18n.t('common.delete'),
      I18n.t('groups.deleteConfirm', { title: Components.escapeHtml(group.name) }),
      async () => {
        try {
          const res = await fetch(`/api/groups/${groupId}`, { method: 'DELETE' });
          const data = await Utils.parseJsonResponse(res);
          if (!res.ok) throw new Error(data.error || I18n.t('common.error'));
          invalidatePlayCache();
          await loadGroups();
          Components.showToast(I18n.t('groups.deleted'), 'success');
          if (typeof onDeleted === 'function') onDeleted();
        } catch (err) {
          Components.showToast(err.message, 'error');
        }
      }
    );
  }

  async function openAssignQuizzesModal(groupId, { allQuizzes = null, preferredMode = 'all', onSaved = null } = {}) {
    const group = cachedGroups.find(g => Number(g.id) === Number(groupId));
    if (!group) return;

    let quizzes = allQuizzes;
    if (!quizzes) {
      try {
        const res = await fetch('/api/quizzes');
        const parsed = res.ok ? await Utils.parseJsonResponse(res) : [];
        quizzes = Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        quizzes = [];
      }
    }

    const selectedSet = new Set(
      (quizzes || [])
        .filter(q => Number(q.group_id) === Number(groupId) && q.is_pinned !== 1)
        .map(q => Number(q.id))
    );

    let modalModeFilter = group.mode !== 'all' ? group.mode : (preferredMode || 'all');
    let searchTerm = '';

    const body = `
      <p style="color: var(--text-secondary); font-size: 14px; margin-bottom: 12px;">
        ${I18n.t('groups.manageQuizzesHint')}
      </p>
      <div class="group-checklist-toolbar">
        <input type="text" id="assign-quiz-search" class="form-input" placeholder="${I18n.t('groups.searchQuizzes')}">
        <select id="assign-quiz-mode-filter" class="form-select" style="width: auto; min-width: 145px;">
          <option value="all" ${modalModeFilter === 'all' ? 'selected' : ''}>${I18n.t('groups.filterAll')}</option>
          <option value="question" ${modalModeFilter === 'question' ? 'selected' : ''}>${I18n.t('dashboard.typeQuestion')}</option>
          <option value="vocabulary" ${modalModeFilter === 'vocabulary' ? 'selected' : ''}>${I18n.t('dashboard.typeVocab')}</option>
        </select>
      </div>
      <div class="group-bulk-select-bar">
        <button type="button" class="btn btn-sm btn-ghost" id="assign-select-all-btn">✅ ${I18n.t('groups.selectAll')}</button>
        <button type="button" class="btn btn-sm btn-ghost" id="assign-deselect-all-btn">⬜ ${I18n.t('groups.deselectAll')}</button>
      </div>
      <div id="assign-quiz-list" class="group-quiz-select-list"></div>
    `;

    const footer = `
      <button class="btn btn-ghost" onclick="Components.closeModal()">${I18n.t('common.cancel')}</button>
      <button class="btn btn-primary" id="save-group-quizzes-btn">💾 ${I18n.t('common.save')}</button>
    `;

    Components.showModal(I18n.t('groups.manageQuizzesTitle', { name: group.name }), body, footer);
    const modalEl = document.getElementById('modal');
    if (modalEl) modalEl.classList.add('modal-wide');

    const refreshList = setupChecklistHandlers(
      'assign-quiz-list',
      quizzes,
      selectedSet,
      groupId,
      () => ({ modeFilter: modalModeFilter, searchTerm })
    );

    document.getElementById('assign-quiz-search')?.addEventListener('input', (e) => {
      searchTerm = e.target.value || '';
      refreshList();
    });
    document.getElementById('assign-quiz-mode-filter')?.addEventListener('change', (e) => {
      modalModeFilter = e.target.value;
      refreshList();
    });

    document.getElementById('assign-select-all-btn')?.addEventListener('click', () => {
      document.querySelectorAll('#assign-quiz-list .group-quiz-checkbox').forEach(cb => {
        selectedSet.add(Number(cb.value));
      });
      refreshList();
    });

    document.getElementById('assign-deselect-all-btn')?.addEventListener('click', () => {
      document.querySelectorAll('#assign-quiz-list .group-quiz-checkbox').forEach(cb => {
        selectedSet.delete(Number(cb.value));
      });
      refreshList();
    });

    document.getElementById('save-group-quizzes-btn')?.addEventListener('click', async () => {
      try {
        const res = await fetch(`/api/groups/${groupId}/quizzes`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quizIds: Array.from(selectedSet) })
        });
        const data = await Utils.parseJsonResponse(res);
        if (!res.ok) throw new Error(data.error || I18n.t('common.error'));
        invalidatePlayCache();
        await loadGroups();
        Components.closeModal();
        Components.showToast(I18n.t('groups.quizzesUpdated'), 'success');
        if (typeof onSaved === 'function') onSaved(data);
      } catch (err) {
        Components.showToast(err.message, 'error');
      }
    });
  }

  async function openMoveQuizModal(quiz, { onSaved = null } = {}) {
    if (!quiz) return;
    await loadGroups();

    const body = `
      <p style="color: var(--text-secondary); margin-bottom: 14px; font-size: 14px;">
        <strong>${Components.escapeHtml(quiz.title)}</strong>
      </p>
      <div class="form-group" style="margin-bottom: 0;">
        <label class="form-label">${I18n.t('groups.selectGroupLabel')}</label>
        <select id="move-quiz-group-select" class="form-select">
          ${renderGroupSelectOptions('all', quiz.group_id)}
        </select>
      </div>
    `;

    const footer = `
      <button class="btn btn-ghost" onclick="Components.closeModal()">${I18n.t('common.cancel')}</button>
      <button class="btn btn-primary" id="confirm-move-quiz-btn">💾 ${I18n.t('common.save')}</button>
    `;

    Components.showModal(I18n.t('groups.moveQuizTitle'), body, footer);

    document.getElementById('confirm-move-quiz-btn')?.addEventListener('click', async () => {
      const val = document.getElementById('move-quiz-group-select')?.value || '';
      const group_id = val ? parseInt(val, 10) : null;
      try {
        const res = await fetch(`/api/quizzes/${quiz.id}/group`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ group_id })
        });
        const data = await Utils.parseJsonResponse(res);
        if (!res.ok) throw new Error(data.error || I18n.t('common.error'));
        invalidatePlayCache();
        await loadGroups();
        Components.closeModal();
        Components.showToast(I18n.t('groups.movedQuiz'), 'success');
        if (typeof onSaved === 'function') onSaved(data);
      } catch (err) {
        Components.showToast(err.message, 'error');
      }
    });
  }

  return {
    loadGroups,
    getGroups,
    setGroups,
    getGroupsForMode,
    getModeBadgeHTML,
    isCollapsed,
    toggleCollapse,
    renderGroupSelectOptions,
    openCreateGroupModal,
    openEditGroupModal,
    deleteGroup,
    openAssignQuizzesModal,
    openMoveQuizModal
  };
})();

window.GroupsUI = GroupsUI;
