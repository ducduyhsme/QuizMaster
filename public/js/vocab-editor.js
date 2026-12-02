// ============================================
// Vocab Editor Module
// ============================================

const VocabEditor = (() => {
  const container = document.getElementById('main-content');
  let vocabList = [];
  let existingQuiz = null;

  const languages = [
    { code: 'en', name: 'Anh' },
    { code: 'zh', name: 'Trung' },
    { code: 'vi', name: 'Việt' },
    { code: 'ko', name: 'Hàn' },
    { code: 'ru', name: 'Nga' },
    { code: 'fr', name: 'Pháp' },
    { code: 'ja', name: 'Nhật' }
  ];

  async function render(quizId = null) {
    vocabList = [];
    existingQuiz = null;

    if (quizId) {
      try {
        const res = await fetch(`/api/quizzes/${quizId}`);
        if (!res.ok) throw new Error('Quiz not found');
        existingQuiz = await res.json();
        
        // Reconstruct vocabList from questions
        const vocabMap = new Map();
        existingQuiz.questions.forEach(q => {
          let w = '', m = '', ipa = q.ipa || null;
          if (q.question_type === 'fill_word_meaning' || q.question_type === 'mcq_word_meaning') {
            w = (q.question_text || '').replace(/^🎧\s*/, '').split('|||')[0].trim();
            m = (q.correct_answer || '').trim();
          } else if (q.question_type === 'fill_meaning_word' || q.question_type === 'mcq_meaning_word') {
            w = (q.correct_answer || '').trim();
            m = (q.question_text || '').replace(/^🎧\s*/, '').split('|||')[0].trim();
          }
          if (w && m) {
            const key = w.toLowerCase() + ':::' + m.toLowerCase();
            if (!vocabMap.has(key)) {
              vocabMap.set(key, { word: w, meaning: m, ipa });
            } else if (ipa && !vocabMap.get(key).ipa) {
              vocabMap.get(key).ipa = ipa;
            }
          }
        });
        vocabList = Array.from(vocabMap.values()).map((v, i) => ({ id: `v_${Date.now()}_${i}`, ...v }));
      } catch (err) {
        Components.showToast(I18n.t('common.error'), 'error');
        window.location.hash = '#dashboard';
        return;
      }
    }

    container.innerHTML = `
      <div style="padding-bottom: 80px;">
        <div class="page-header">
          <h1 data-i18n="${quizId ? 'vocab.editTitle' : 'vocab.createTitle'}">${quizId ? 'Sửa bộ từ vựng' : 'Tạo bộ từ vựng'}</h1>
        </div>

        <div class="card" style="margin-bottom: 32px;">
          <div class="form-group">
            <label class="form-label" data-i18n="create.quizTitle">Tên Quiz</label>
            <input type="text" id="vocab-title" class="form-input" data-i18n-placeholder="create.quizTitlePlaceholder" placeholder="Nhập tên quiz..." value="${existingQuiz ? Components.escapeHtml(existingQuiz.title) : ''}">
          </div>
          <div class="form-group">
            <label class="form-label" data-i18n="create.description">Mô tả</label>
            <textarea id="vocab-description" class="form-textarea" data-i18n-placeholder="create.descriptionPlaceholder" placeholder="Nhập mô tả (tùy chọn)...">${existingQuiz ? Components.escapeHtml(existingQuiz.description) : ''}</textarea>
          </div>
          <div class="form-group">
            <label class="form-label">🔒 Quyền riêng tư</label>
            <select id="vocab-visibility" class="form-select">
              <option value="private" ${(existingQuiz && existingQuiz.visibility === 'private') || !existingQuiz ? 'selected' : ''}>🔒 Riêng tư (Private) — Ẩn mã code, chỉ mình bạn xem được</option>
              <option value="unlisted" ${existingQuiz && existingQuiz.visibility === 'unlisted' ? 'selected' : ''}>🔗 Không công khai (Unlisted) — Có mã code chia sẻ, ẩn khỏi Cộng đồng</option>
              <option value="public" ${existingQuiz && existingQuiz.visibility === 'public' ? 'selected' : ''}>🌐 Công khai (Public) — Hiển thị trên trang Cộng đồng chia sẻ</option>
            </select>
          </div>
          <div class="form-group" id="vocab-group-wrapper" style="margin-bottom: 0; ${existingQuiz && existingQuiz.is_pinned === 1 ? 'display: none;' : ''}">
            <label class="form-label">${I18n.t('groups.selectGroupLabel')}</label>
            <select id="vocab-group" class="form-select">
              <option value="">${I18n.t('groups.noGroupOption')}</option>
            </select>
          </div>
        </div>

        <div class="card" style="margin-bottom: 32px;">
          <div class="card-header">
            <h2 class="card-title">Nhập danh sách từ vựng — <span id="vocab-count-label" data-i18n="vocab.count">Số từ: 0</span></h2>
          </div>
          
          <div class="vocab-input-section" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 24px; margin-bottom: 24px;">
            <div class="vocab-input-col" style="display: flex; flex-direction: column; background: rgba(255, 255, 255, 0.02); border: 1px solid var(--border-color); border-radius: 14px; padding: 18px;">
              <label class="form-label" data-i18n="vocab.vocabLang" style="margin-bottom: 8px; font-weight: 700;">Ngôn ngữ Từ vựng</label>
              <select id="vocab-lang" class="form-select" style="margin-bottom: 16px;">
                ${languages.map(l => `<option value="${l.code}" ${(existingQuiz && existingQuiz.vocab_lang === l.code) || (!existingQuiz && l.code === 'en') ? 'selected' : ''}>${l.name}</option>`).join('')}
              </select>
              <textarea id="bulk-words" class="form-textarea" data-i18n-placeholder="vocab.textareaWord" placeholder="Mỗi dòng 1 từ" style="height: 200px;"></textarea>
            </div>
            <div class="vocab-input-col" style="display: flex; flex-direction: column; background: rgba(255, 255, 255, 0.02); border: 1px solid var(--border-color); border-radius: 14px; padding: 18px;">
              <label class="form-label" data-i18n="vocab.meaningLang" style="margin-bottom: 8px; font-weight: 700;">Ngôn ngữ cột Nghĩa</label>
              <select id="meaning-lang" class="form-select" style="margin-bottom: 16px;">
                ${languages.map(l => `<option value="${l.code}" ${(existingQuiz && existingQuiz.meaning_lang === l.code) || (!existingQuiz && l.code === 'vi') ? 'selected' : ''}>${l.name}</option>`).join('')}
              </select>
              <textarea id="bulk-meanings" class="form-textarea" data-i18n-placeholder="vocab.textareaMeaning" placeholder="Mỗi dòng 1 nghĩa" style="height: 200px;"></textarea>
            </div>
            <div class="vocab-input-col" style="display: flex; flex-direction: column; background: rgba(255, 255, 255, 0.02); border: 1px solid var(--border-color); border-radius: 14px; padding: 18px;">
              <label class="form-label" data-i18n="vocab.ipa" style="margin-bottom: 8px; font-weight: 700;">Phiên âm (IPA)</label>
              <div style="height: 44px; display: flex; align-items: center; color: var(--text-muted); font-size: 13px; font-style: italic; margin-bottom: 16px;">Tùy chọn (Optional)</div>
              <textarea id="bulk-ipas" class="form-textarea" data-i18n-placeholder="vocab.textareaIpa" placeholder="Có thể để trống" style="height: 200px;"></textarea>
            </div>
          </div>
          
          <div class="flex justify-between items-center">
            <button id="add-bulk-btn" class="btn btn-ghost" style="border: 1px solid var(--border-color); border-radius: 10px; padding: 10px 20px;">
              <span data-i18n="vocab.addToList">Thêm vào danh sách</span>
            </button>
          </div>
        </div>
        
        <div class="card" style="margin-bottom: 32px;">
          <div class="table-container">
            <table class="table vocab-table">
              <thead>
                <tr>
                  <th width="5%" data-i18n="vocab.colNum">#</th>
                  <th width="30%" data-i18n="vocab.colWord">Từ</th>
                  <th width="30%" data-i18n="vocab.colMeaning">Nghĩa</th>
                  <th width="20%" data-i18n="vocab.colIpa">Phiên âm</th>
                  <th width="15%" data-i18n="vocab.colAction">Thao tác</th>
                </tr>
              </thead>
              <tbody id="vocab-list">
                <!-- Vocab rows will be injected here -->
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="fixed-bottom-bar">
        <div class="fixed-bottom-bar-inner">
          <button id="cancel-btn" class="btn btn-ghost btn-lg" data-i18n="common.cancel">Hủy</button>
          <div style="display: flex; gap: 12px; align-items: center;">
            ${existingQuiz ? `<button type="button" class="btn btn-ghost btn-lg" onclick="App.exportQuiz(${existingQuiz.id}, event)" style="display: inline-flex; align-items: center; gap: 6px;">📤 ${I18n.t('export.downloadExcel')}</button>` : ''}
            <button id="save-quiz-btn" class="btn btn-primary btn-lg" style="padding: 12px 28px; font-weight: 700; border-radius: 12px; cursor: pointer;">
              <span class="btn-icon">💾</span> <span data-i18n="vocab.save">Lưu thành Quiz</span>
            </button>
          </div>
        </div>
      </div>
    `;

    I18n.updateDOM();
    updateCountLabel();
    renderVocabList();
    setupEventListeners();

    const preselectedGroup = (!existingQuiz && window.App && typeof App.getPendingCreateGroupId === 'function')
      ? App.getPendingCreateGroupId()
      : (existingQuiz ? existingQuiz.group_id : null);
    if (!existingQuiz && window.App && typeof App.clearPendingCreateGroupId === 'function') {
      App.clearPendingCreateGroupId();
    }
    if (window.GroupsUI && !(existingQuiz && existingQuiz.is_pinned === 1)) {
      GroupsUI.loadGroups().then(() => {
        const gSel = document.getElementById('vocab-group');
        if (gSel) gSel.innerHTML = GroupsUI.renderGroupSelectOptions('vocabulary', preselectedGroup);
      });
    }
  }

  function updateCountLabel() {
    const el = document.getElementById('vocab-count-label');
    if (el) {
      el.textContent = I18n.t('vocab.count', { count: vocabList.length });
    }
  }

  function renderVocabList() {
    const listEl = document.getElementById('vocab-list');
    listEl.innerHTML = '';
    
    if (vocabList.length === 0) {
      listEl.innerHTML = `<tr><td colspan="5" class="text-center text-muted py-4">Chưa có từ vựng nào</td></tr>`;
      return;
    }

    vocabList.forEach((v, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><input type="text" value="${Components.escapeHtml(v.word)}" data-id="${v.id}" data-field="word" class="vocab-inline-edit"></td>
        <td><input type="text" value="${Components.escapeHtml(v.meaning)}" data-id="${v.id}" data-field="meaning" class="vocab-inline-edit"></td>
        <td><input type="text" value="${Components.escapeHtml(v.ipa || '')}" data-id="${v.id}" data-field="ipa" class="vocab-inline-edit"></td>
        <td>
          <div class="actions-cell">
            <button class="btn btn-ghost btn-sm move-up-btn" data-index="${idx}" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn btn-ghost btn-sm move-down-btn" data-index="${idx}" ${idx === vocabList.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn btn-ghost btn-sm delete-vocab-btn text-danger" data-id="${v.id}">🗑</button>
          </div>
        </td>
      `;
      listEl.appendChild(tr);
    });

    // Inline edit listeners
    document.querySelectorAll('.vocab-inline-edit').forEach(input => {
      input.addEventListener('change', (e) => {
        const id = e.target.getAttribute('data-id');
        const field = e.target.getAttribute('data-field');
        const item = vocabList.find(i => i.id === id);
        if (item) {
          item[field] = e.target.value.trim();
        }
      });
    });

    // Move buttons
    document.querySelectorAll('.move-up-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-index'));
        if (idx > 0) {
          [vocabList[idx - 1], vocabList[idx]] = [vocabList[idx], vocabList[idx - 1]];
          renderVocabList();
        }
      });
    });

    document.querySelectorAll('.move-down-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = parseInt(e.currentTarget.getAttribute('data-index'));
        if (idx < vocabList.length - 1) {
          [vocabList[idx + 1], vocabList[idx]] = [vocabList[idx], vocabList[idx + 1]];
          renderVocabList();
        }
      });
    });

    // Delete buttons
    document.querySelectorAll('.delete-vocab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        vocabList = vocabList.filter(i => i.id !== id);
        updateCountLabel();
        renderVocabList();
      });
    });
  }

  function setupEventListeners() {
    const bulkWordsInput = document.getElementById('bulk-words');
    if (bulkWordsInput) {
      bulkWordsInput.addEventListener('input', (e) => {
        const val = e.target.value || '';
        if (/[\u4e00-\u9fa5\u3400-\u4dbf]/.test(val)) {
          const select = document.getElementById('vocab-lang');
          if (select && select.value !== 'zh') select.value = 'zh';
        }
      });
    }

    document.getElementById('add-bulk-btn').addEventListener('click', () => {
      const words = document.getElementById('bulk-words').value.split('\n');
      const meanings = document.getElementById('bulk-meanings').value.split('\n');
      const ipas = document.getElementById('bulk-ipas').value.split('\n');
      
      let added = 0;
      const maxLen = Math.max(words.length, meanings.length);
      for (let i = 0; i < maxLen; i++) {
        const w = (words[i] || '').trim();
        const m = (meanings[i] || '').trim();
        const ipa = (ipas[i] || '').trim();
        
        if (w && m) {
          vocabList.push({ id: 'v_' + Date.now() + '_' + added, word: w, meaning: m, ipa: ipa });
          added++;
        }
      }
      
      if (added > 0) {
        document.getElementById('bulk-words').value = '';
        document.getElementById('bulk-meanings').value = '';
        document.getElementById('bulk-ipas').value = '';
        updateCountLabel();
        renderVocabList();
        Components.showToast(`Đã thêm ${added} từ vào danh sách`, 'success');
      } else {
        Components.showToast('Vui lòng nhập ít nhất 1 từ và 1 nghĩa tương ứng', 'warning');
      }
    });

    document.getElementById('save-quiz-btn').addEventListener('click', async () => {
      const title = document.getElementById('vocab-title').value.trim();
      if (!title) return Components.showToast('Vui lòng nhập tên Quiz', 'warning');
      if (vocabList.length === 0) return Components.showToast('Danh sách từ vựng trống', 'warning');
      
      const vocabGroupVal = document.getElementById('vocab-group')?.value || '';
      const payload = {
        title,
        description: document.getElementById('vocab-description').value.trim(),
        vocab_lang: document.getElementById('vocab-lang').value,
        meaning_lang: document.getElementById('meaning-lang').value,
        visibility: document.getElementById('vocab-visibility').value,
        group_id: (existingQuiz && existingQuiz.is_pinned === 1) ? existingQuiz.group_id : (vocabGroupVal ? parseInt(vocabGroupVal, 10) : null),
        words: vocabList.map(v => ({ word: v.word, meaning: v.meaning, ipa: v.ipa }))
      };
      
      try {
        let url = '/api/quizzes/vocabulary';
        let method = 'POST';
        if (existingQuiz) {
          url = `/api/quizzes/${existingQuiz.id}/vocabulary`;
          method = 'PUT';
        }
        
        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        
        const data = await Utils.parseJsonResponse(res);
        if (!res.ok) {
          throw new Error(data.error || 'Failed to save');
        }
        
        if (window.PlayerState) PlayerState.cachedPlayQuizzes = null;
        Components.showToast(I18n.t('create.saved'), 'success');
        window.location.hash = '#dashboard';
      } catch (err) {
        Components.showToast(err.message, 'error');
      }
    });

    document.getElementById('cancel-btn').addEventListener('click', () => {
      window.location.hash = '#dashboard';
    });
  }

  return { render };
})();
