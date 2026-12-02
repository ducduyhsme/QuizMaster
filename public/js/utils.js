// ============================================
// Utils - Common Shared Helpers
// ============================================

const Utils = (() => {
  function getCurrentUserObj() {
    if (typeof Auth !== 'undefined' && typeof Auth.getUser === 'function') {
      const u = Auth.getUser();
      if (u) return u;
    }
    if (window.Auth && typeof window.Auth.getUser === 'function') {
      const u = window.Auth.getUser();
      if (u) return u;
    }
    try {
      const stored = localStorage.getItem('quizmaster-user');
      if (stored) return JSON.parse(stored);
    } catch (e) {}
    return null;
  }

  function getCurrentUserId() {
    const user = getCurrentUserObj();
    return (user && (user.id || user.userId)) ? Number(user.id || user.userId) : 1;
  }

  function getProgressKeyPrefix() {
    const uid = getCurrentUserId();
    return `quizmaster-progress-u${uid}-`;
  }

  function normalizeText(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .normalize('NFC')
      .replace(/\u2212/g, '-')
      .replace(/\s+/g, ' ');
  }

  function isMcqQuestion(question) {
    if (!question) return false;
    return Boolean(
      (question.question_type && String(question.question_type).startsWith('mcq')) ||
      (question.question_text && String(question.question_text).includes('|||'))
    );
  }

  function parseMcqQuestionText(questionText) {
    const raw = String(questionText || '');
    const lastIdx = raw.lastIndexOf('|||');
    if (lastIdx === -1) return { prompt: raw, options: [] };

    const tryParse = (idx) => {
      try {
        const parsed = JSON.parse(raw.slice(idx + 3));
        if (Array.isArray(parsed)) {
          return { prompt: raw.slice(0, idx), options: parsed.map(o => String(o ?? '')) };
        }
      } catch (e) {}
      return null;
    };

    const fromLast = tryParse(lastIdx);
    if (fromLast) return fromLast;

    const firstIdx = raw.indexOf('|||');
    if (firstIdx !== -1 && firstIdx !== lastIdx) {
      const fromFirst = tryParse(firstIdx);
      if (fromFirst) return fromFirst;
    }

    return { prompt: raw.slice(0, lastIdx), options: [] };
  }

  function isSingleSlashedExpression(str) {
    const s = String(str || '').trim();
    if (!s.includes('/')) return true;
    if (/:\/\/|:\//.test(s)) return true;
    if (/^\/[^/]+\/$/.test(s)) return true;
    if (/\d\s*\/\s*\d|\)\s*\/\s*\d|\d\s*\/\s*\(/.test(s)) return true;
    if (/[+−×÷*^=]|\s-\s/.test(s)) return true;

    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === '/' && depth > 0) return true;
    }
    return false;
  }

  function splitAlternativeAnswers(str) {
    const s = String(str || '').trim();
    if (!s) return [];
    if (/^\/[^/]+\/$/.test(s)) {
      const inner = s.slice(1, -1).trim();
      return inner ? [inner] : [];
    }
    if (isSingleSlashedExpression(s)) {
      return [s];
    }
    return s.split('/').map(p => p.trim()).filter(Boolean);
  }

  function formatAnswerForDisplay(correctAnswer, isMcq = false) {
    const safe = String(correctAnswer ?? '');
    if (isMcq || !safe.includes('/')) return safe;
    const parts = splitAlternativeAnswers(safe);
    return parts.length > 1 ? parts.join(' / ') : safe;
  }

  /**
   * Parse a Fetch JSON response safely, surfacing clear errors if HTML/text is returned.
   */
  async function parseJsonResponse(res) {
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch (_) {
      const trimmed = text.trim();
      if (trimmed.startsWith('<') || /<!doctype|<html/i.test(trimmed)) {
        throw new Error(
          `Server trả về HTML thay vì JSON (HTTP ${res.status}). Hãy tắt cửa sổ QuizMaster Server cũ, chạy lại Start-QuizMaster.bat (node server.js) rồi tải lại trang.`
        );
      }
      throw new Error(`Phản hồi không hợp lệ từ server (HTTP ${res.status})`);
    }
  }

  return {
    getCurrentUserObj,
    getCurrentUserId,
    getProgressKeyPrefix,
    normalizeText,
    isMcqQuestion,
    parseMcqQuestionText,
    isSingleSlashedExpression,
    splitAlternativeAnswers,
    formatAnswerForDisplay,
    parseJsonResponse
  };
})();

window.Utils = Utils;
