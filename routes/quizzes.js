const express = require('express');
const { quizzes, questions, bulkInsertQuestions, ensureWrongQuiz, ensureWrongQuizForUser } = require('../database');
const { generateQuestionsFromVocab, ensureVocabQuizUpToDate } = require('../services/vocabService');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
  try {
    const userQuizzes = quizzes.getAllForUser(req.user.userId);
    res.json(userQuizzes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/code/:code', (req, res) => {
  try {
    const currentUserId = req.user ? req.user.userId : null;
    const quiz = quizzes.getByCode(req.params.code, currentUserId);
    if (!quiz) return res.status(404).json({ error: 'Quiz không tồn tại hoặc ở chế độ Riêng tư' });
    let qs = questions.getByQuizId(quiz.id);
    qs = ensureVocabQuizUpToDate(quiz, qs);
    res.json({ ...quiz, questions: qs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id', (req, res) => {
  try {
    const quiz = quizzes.getById(parseInt(req.params.id));
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    
    const currentUserId = req.user ? req.user.userId : null;
    if (quiz.visibility === 'private' && (!currentUserId || Number(quiz.user_id) !== Number(currentUserId))) {
      return res.status(403).json({ error: 'Quiz này ở chế độ Riêng tư' });
    }

    let qs = questions.getByQuizId(quiz.id);
    qs = ensureVocabQuizUpToDate(quiz, qs);
    res.json({ ...quiz, questions: qs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireAuth, (req, res) => {
  try {
    const { title, description, visibility = 'private', group_id = null, questions: initialQuestions } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });
    const code = require('../database').generateUniqueCode();
    const quizId = quizzes.create(req.user.userId, code, title, description || '', 'question', null, null, visibility, group_id);
    if (Array.isArray(initialQuestions) && initialQuestions.length > 0) {
      const sanitized = initialQuestions
        .filter(q => q && String(q.question_text || '').trim() && String(q.correct_answer || '').trim())
        .map(q => ({
          question_text: String(q.question_text).trim(),
          correct_answer: String(q.correct_answer).trim(),
          image_path: q.image_path || null,
          audio_path: q.audio_path || null,
          ipa: q.ipa || null,
          question_type: q.question_type || 'fill'
        }));
      if (sanitized.length > 0) {
        bulkInsertQuestions(quizId, sanitized);
      }
    }
    const quiz = quizzes.getById(quizId);
    res.status(201).json(quiz);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireAuth, (req, res) => {
  try {
    const quizId = parseInt(req.params.id);
    const { title, description, visibility = 'private', group_id } = req.body;
    const existing = quizzes.getById(quizId);
    if (!existing || Number(existing.user_id) !== Number(req.user.userId)) {
      return res.status(403).json({ error: 'Bạn không có quyền sửa Quiz này' });
    }

    quizzes.update(quizId, req.user.userId, title || existing.title, description ?? existing.description, existing.quiz_type, existing.vocab_lang, existing.meaning_lang, visibility, group_id);
    const updated = quizzes.getById(quizId);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id/group', requireAuth, (req, res) => {
  try {
    const quizId = parseInt(req.params.id, 10);
    const { group_id = null } = req.body;
    const existing = quizzes.getById(quizId);
    if (!existing || Number(existing.user_id) !== Number(req.user.userId)) {
      return res.status(403).json({ error: 'Bạn không có quyền sửa Quiz này' });
    }
    if (existing.is_pinned === 1) {
      return res.status(400).json({ error: 'Không thể di chuyển bộ câu sai mặc định' });
    }
    const updated = quizzes.setGroup(quizId, req.user.userId, group_id);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireAuth, (req, res) => {
  try {
    const quizId = parseInt(req.params.id);
    const deleted = quizzes.delete(quizId, req.user.userId);
    if (!deleted) return res.status(403).json({ error: 'Không thể xóa Quiz này' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Vocabulary Quiz Routes ---

router.post('/vocabulary', requireAuth, (req, res) => {
  try {
    const { title, description, vocab_lang, meaning_lang, words, visibility = 'private', group_id = null } = req.body;
    if (!title || !words || !words.length) {
      return res.status(400).json({ error: 'Title and words are required' });
    }
    const code = require('../database').generateUniqueCode();
    const quizId = quizzes.create(req.user.userId, code, title, description || '', 'vocabulary', vocab_lang, meaning_lang, visibility, group_id);
    
    const generatedQuestions = generateQuestionsFromVocab(words);
    bulkInsertQuestions(quizId, generatedQuestions);
    
    const quiz = quizzes.getById(quizId);
    res.status(201).json(quiz);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id/vocabulary', requireAuth, (req, res) => {
  try {
    const quizId = parseInt(req.params.id);
    const { title, description, vocab_lang, meaning_lang, words, visibility = 'private', group_id } = req.body;
    const quiz = quizzes.getById(quizId);
    if (!quiz || Number(quiz.user_id) !== Number(req.user.userId)) {
      return res.status(403).json({ error: 'Bạn không có quyền sửa Quiz này' });
    }
    
    quizzes.update(quizId, req.user.userId, title || quiz.title, description ?? quiz.description, 'vocabulary', vocab_lang, meaning_lang, visibility, group_id);
    
    questions.deleteByQuizId(quizId);
    
    if (words && words.length > 0) {
      const generatedQuestions = generateQuestionsFromVocab(words);
      bulkInsertQuestions(quizId, generatedQuestions);
    }
    
    const updated = quizzes.getById(quizId);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/wrong-words/add', requireAuth, (req, res) => {
  try {
    const { quizId, word, meaning, ipa } = req.body;
    if (!word || !meaning) {
      return res.status(400).json({ error: 'Word and meaning are required' });
    }

    const cleanWord = String(word).replace(/^🎧\s*/, '').split('|||')[0].trim();
    const cleanMeaning = String(meaning).split('|||')[0].trim();
    const cleanIpa = ipa ? String(ipa).trim() : '';

    if (!cleanWord || !cleanMeaning) {
      return res.status(400).json({ error: 'Word and meaning cannot be empty' });
    }

    let targetGroupId = null;
    if (quizId) {
      const sourceQuiz = quizzes.getById(parseInt(quizId, 10));
      if (sourceQuiz && Number(sourceQuiz.user_id) === Number(req.user.userId) && sourceQuiz.group_id) {
        targetGroupId = sourceQuiz.group_id;
      }
    }

    const wrongQuiz = ensureWrongQuiz(req.user.userId, 'vocabulary', targetGroupId, true);
    if (!wrongQuiz) {
      return res.status(500).json({ error: 'Could not find wrong words quiz' });
    }

    const qs = questions.getByQuizId(wrongQuiz.id);
    const wordMap = new Map();

    for (const q of qs) {
      let w = '', m = '', p = q.ipa || '';
      if (q.question_type === 'fill_word_meaning' || q.question_type === 'mcq_word_meaning') {
        w = (q.question_text || '').replace(/^🎧\s*/, '').split('|||')[0].trim();
        m = (q.correct_answer || '').split('|||')[0].trim();
      } else if (q.question_type === 'fill_meaning_word' || q.question_type === 'mcq_meaning_word') {
        w = (q.correct_answer || '').split('|||')[0].trim();
        m = (q.question_text || '').replace(/^🎧\s*/, '').split('|||')[0].trim();
      }
      if (w && m) {
        const key = w.toLowerCase() + ':::' + m.toLowerCase();
        if (!wordMap.has(key)) {
          wordMap.set(key, { word: w, meaning: m, ipa: p });
        } else if (p && !wordMap.get(key).ipa) {
          wordMap.get(key).ipa = p;
        }
      }
    }

    const targetKey = cleanWord.toLowerCase() + ':::' + cleanMeaning.toLowerCase();
    let updated = false;

    if (!wordMap.has(targetKey)) {
      wordMap.set(targetKey, { word: cleanWord, meaning: cleanMeaning, ipa: cleanIpa });
      updated = true;
    } else if (cleanIpa && !wordMap.get(targetKey).ipa) {
      wordMap.get(targetKey).ipa = cleanIpa;
      updated = true;
    }

    if (updated) {
      const allWords = Array.from(wordMap.values());
      const newQuestions = generateQuestionsFromVocab(allWords);
      questions.deleteByQuizId(wrongQuiz.id);
      bulkInsertQuestions(wrongQuiz.id, newQuestions);
      return res.json({ success: true, added: true, wordCount: allWords.length, wrongQuizId: wrongQuiz.id });
    }

    return res.json({ success: true, added: false, wordCount: wordMap.size, wrongQuizId: wrongQuiz.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/wrong-questions/add', requireAuth, (req, res) => {
  try {
    const {
      quizId,
      question_text,
      correct_answer,
      question_type = 'fill',
      image_path = null,
      audio_path = null,
      ipa = null
    } = req.body;

    const cleanQText = String(question_text || '').trim();
    const cleanCAns = String(correct_answer || '').trim();
    const cleanQType = String(question_type || 'fill').trim() || 'fill';

    if (!cleanQText || !cleanCAns) {
      return res.status(400).json({ error: 'Question text and correct answer are required' });
    }

    let targetGroupId = null;
    if (quizId) {
      const sourceQuiz = quizzes.getById(parseInt(quizId, 10));
      if (sourceQuiz && Number(sourceQuiz.user_id) === Number(req.user.userId) && sourceQuiz.group_id) {
        targetGroupId = sourceQuiz.group_id;
      }
    }

    const wrongQuiz = ensureWrongQuiz(req.user.userId, 'question', targetGroupId, true);
    if (!wrongQuiz) {
      return res.status(500).json({ error: 'Could not find wrong questions quiz' });
    }

    const norm = (str) => String(str || '').trim().toLowerCase().normalize('NFC').replace(/\u2212/g, '-').replace(/\s+/g, ' ');
    const targetKey = `${norm(cleanQText)}|||${norm(cleanCAns)}|||${cleanQType}`;

    const existingQs = questions.getByQuizId(wrongQuiz.id);
    const alreadyExists = existingQs.some(eq =>
      `${norm(eq.question_text)}|||${norm(eq.correct_answer)}|||${String(eq.question_type || 'fill')}` === targetKey
    );

    if (alreadyExists) {
      return res.json({ success: true, added: false, questionCount: existingQs.length, wrongQuizId: wrongQuiz.id });
    }

    const maxOrder = questions.getMaxOrder(wrongQuiz.id);
    questions.create(
      wrongQuiz.id,
      cleanQText,
      cleanCAns,
      image_path || null,
      audio_path || null,
      maxOrder + 1,
      ipa || null,
      cleanQType
    );

    return res.json({
      success: true,
      added: true,
      questionCount: existingQs.length + 1,
      wrongQuizId: wrongQuiz.id
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
