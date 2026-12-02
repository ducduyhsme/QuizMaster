const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'quiz.db');

// Ensure data directory exists
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let db = null;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

async function initDatabase() {
  const SQL = await initSqlJs();

  // Load existing database or create new one
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  // Enable foreign keys
  db.run('PRAGMA foreign_keys = ON');

  // 1. Users Table
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Ensure Admin User (admin / admin) exists with ID 1
  let adminUser = queryOne('SELECT * FROM users WHERE username = ?', ['admin']);
  if (!adminUser) {
    db.run('INSERT INTO users (username, password_hash) VALUES (?, ?)', ['admin', hashPassword('admin')]);
    adminUser = queryOne('SELECT * FROM users WHERE username = ?', ['admin']);
  }

  // 2. Quiz Groups Table
  db.run(`
    CREATE TABLE IF NOT EXISTS quiz_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      mode TEXT DEFAULT 'all',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // 3. Quizzes Table
  db.run(`
    CREATE TABLE IF NOT EXISTS quizzes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT 1,
      group_id INTEGER DEFAULT NULL,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      quiz_type TEXT DEFAULT 'question',
      vocab_lang TEXT DEFAULT NULL,
      meaning_lang TEXT DEFAULT NULL,
      visibility TEXT DEFAULT 'private',
      is_pinned INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES quiz_groups(id) ON DELETE SET NULL
    )
  `);

  // Migrations for quizzes table
  try { db.run("ALTER TABLE quizzes ADD COLUMN quiz_type TEXT DEFAULT 'question'"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN vocab_lang TEXT DEFAULT NULL"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN meaning_lang TEXT DEFAULT NULL"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN is_pinned INTEGER DEFAULT 0"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN user_id INTEGER DEFAULT 1"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN visibility TEXT DEFAULT 'private'"); } catch (e) {}
  try { db.run("ALTER TABLE quizzes ADD COLUMN group_id INTEGER DEFAULT NULL"); } catch (e) {}

  // Update NULL user_id / NULL visibility for existing quizzes
  db.run("UPDATE quizzes SET user_id = 1 WHERE user_id IS NULL");
  db.run("UPDATE quizzes SET visibility = 'private' WHERE visibility IS NULL");

  // Ensure all users and groups have their pinned wrong-item quizzes
  const existingUsers = queryAll('SELECT id FROM users');
  for (const u of existingUsers) {
    ensureWrongQuizForUser(u.id, false);
  }
  const existingGroups = queryAll('SELECT id FROM quiz_groups');
  for (const g of existingGroups) {
    ensureWrongQuizzesForGroup(g.id, false);
  }

  // 3. Questions Table
  db.run(`
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quiz_id INTEGER NOT NULL,
      question_text TEXT NOT NULL,
      correct_answer TEXT NOT NULL,
      image_path TEXT DEFAULT NULL,
      audio_path TEXT DEFAULT NULL,
      order_index INTEGER DEFAULT 0,
      ipa TEXT DEFAULT NULL,
      question_type TEXT DEFAULT 'fill',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    )
  `);

  try { db.run("ALTER TABLE questions ADD COLUMN ipa TEXT DEFAULT NULL"); } catch (e) {}
  try { db.run("ALTER TABLE questions ADD COLUMN question_type TEXT DEFAULT 'fill'"); } catch (e) {}

  // 4. Game Sessions Table (Unfinished progress for each quiz & qtype)
  db.run(`
    CREATE TABLE IF NOT EXISTS game_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      quiz_id INTEGER NOT NULL,
      qtype TEXT NOT NULL,
      session_data TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, quiz_id, qtype),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
    )
  `);

  // 5. User Settings Table
  db.run(`
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id INTEGER PRIMARY KEY,
      settings_data TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // 6. User Auth Sessions Table (Persistent auth tokens across server restarts)
  db.run(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      username TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Create Indexes
  db.run('CREATE INDEX IF NOT EXISTS idx_quiz_groups_user_id ON quiz_groups(user_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_quizzes_code ON quizzes(code)');
  db.run('CREATE INDEX IF NOT EXISTS idx_quizzes_user_id ON quizzes(user_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_quizzes_group_id ON quizzes(group_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_quizzes_visibility ON quizzes(visibility)');
  db.run('CREATE INDEX IF NOT EXISTS idx_questions_quiz_id ON questions(quiz_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_game_sessions_user ON game_sessions(user_id)');

  saveDatabase();
  console.log('✅ Database initialized successfully');
  return db;
}

function ensureWrongQuiz(userId, quizType = 'vocabulary', groupId = null, shouldSave = true) {
  try {
    const normalizedType = quizType === 'question' ? 'question' : 'vocabulary';
    const normalizedGroupId = groupId ? Number(groupId) : null;

    let existing = null;
    if (normalizedGroupId) {
      existing = queryOne(
        "SELECT * FROM quizzes WHERE user_id = ? AND group_id = ? AND quiz_type = ? AND is_pinned = 1",
        [userId, normalizedGroupId, normalizedType]
      );
    } else {
      existing = queryOne(
        "SELECT * FROM quizzes WHERE user_id = ? AND group_id IS NULL AND quiz_type = ? AND is_pinned = 1",
        [userId, normalizedType]
      );
      if (!existing && normalizedType === 'vocabulary') {
        const legacyCode = userId === 1 ? 'WRONG0' : `WRONG_${userId}`;
        existing = queryOne("SELECT * FROM quizzes WHERE user_id = ? AND code = ?", [userId, legacyCode]);
        if (existing) {
          db.run("UPDATE quizzes SET is_pinned = 1, group_id = NULL WHERE id = ?", [existing.id]);
          if (shouldSave) saveDatabase();
        }
      }
    }

    if (existing) return existing;

    let code;
    if (normalizedGroupId) {
      code = normalizedType === 'question' ? `WRONGQG_${normalizedGroupId}` : `WRONGVG_${normalizedGroupId}`;
    } else if (normalizedType === 'question') {
      code = userId === 1 ? 'WRONGQ0' : `WRONGQ_${userId}`;
    } else {
      code = userId === 1 ? 'WRONG0' : `WRONG_${userId}`;
    }

    const codeConflict = queryOne('SELECT id FROM quizzes WHERE code = ?', [code]);
    if (codeConflict) {
      code = generateUniqueCode();
    }

    const title = normalizedType === 'question' ? 'Câu hay làm sai' : 'Các từ sai/hay quên';
    const description = normalizedType === 'question'
      ? 'Danh sách các câu hỏi bạn đã trả lời sai hoặc bấm Không nhớ'
      : 'Danh sách các từ vựng bạn đã trả lời sai hoặc bấm Không nhớ';

    db.run(
      "INSERT INTO quizzes (user_id, group_id, code, title, description, quiz_type, is_pinned, visibility) VALUES (?, ?, ?, ?, ?, ?, 1, 'private')",
      [userId, normalizedGroupId, code, title, description, normalizedType]
    );
    const created = queryOne("SELECT * FROM quizzes WHERE code = ?", [code]);
    if (shouldSave) saveDatabase();
    return created;
  } catch (e) {
    console.error(`Error ensuring wrong quiz (${quizType}, group=${groupId}) for user ${userId}:`, e);
    return null;
  }
}

function ensureWrongQuizForUser(userId, shouldSave = true) {
  ensureWrongQuiz(userId, 'vocabulary', null, false);
  ensureWrongQuiz(userId, 'question', null, false);
  if (shouldSave) saveDatabase();
}

function ensureWrongQuizzesForGroup(groupId, shouldSave = true) {
  try {
    const group = queryOne('SELECT * FROM quiz_groups WHERE id = ?', [groupId]);
    if (!group) return;
    if (group.mode === 'all' || group.mode === 'question') {
      ensureWrongQuiz(group.user_id, 'question', group.id, false);
    }
    if (group.mode === 'all' || group.mode === 'vocabulary') {
      ensureWrongQuiz(group.user_id, 'vocabulary', group.id, false);
    }
    if (shouldSave) saveDatabase();
  } catch (e) {
    console.error(`Error ensuring wrong quizzes for group ${groupId}:`, e);
  }
}

function saveDatabase() {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function queryOne(sql, params = []) {
  const results = queryAll(sql, params);
  return results.length > 0 ? results[0] : null;
}

function runSql(sql, params = []) {
  db.run(sql, params);
  saveDatabase();
}

function generateUniqueCode() {
  let code;
  let attempts = 0;
  do {
    code = String(Math.floor(100000 + Math.random() * 900000));
    attempts++;
    if (attempts > 1000) throw new Error('Unable to generate unique code');
    const existing = queryOne('SELECT code FROM quizzes WHERE code = ?', [code]);
    if (!existing) break;
  } while (true);
  return code;
}

// User CRUD & Auth
const users = {
  findByUsername(username) {
    return queryOne('SELECT * FROM users WHERE LOWER(username) = LOWER(?)', [username]);
  },
  findById(id) {
    return queryOne('SELECT id, username, created_at FROM users WHERE id = ?', [id]);
  },
  create(username, password) {
    const passwordHash = hashPassword(password);
    db.run('INSERT INTO users (username, password_hash) VALUES (?, ?)', [username, passwordHash]);
    const user = queryOne('SELECT id, username FROM users WHERE username = ?', [username]);
    saveDatabase();
    if (user) {
      ensureWrongQuizForUser(user.id, true);
    }
    return user;
  },
  verifyPassword(user, password) {
    if (!user || !user.password_hash) return false;
    const stored = user.password_hash;
    if (stored.startsWith('scrypt$')) {
      const parts = stored.split('$');
      if (parts.length === 3) {
        const salt = parts[1];
        const origHash = parts[2];
        const testHash = crypto.scryptSync(String(password), salt, 64).toString('hex');
        try {
          return crypto.timingSafeEqual(Buffer.from(testHash, 'hex'), Buffer.from(origHash, 'hex'));
        } catch (e) {
          return false;
        }
      }
    }
    // Backward compatibility for legacy SHA-256 passwords
    const legacyHash = crypto.createHash('sha256').update(String(password)).digest('hex');
    if (legacyHash === stored) {
      // Auto-upgrade to scrypt
      try {
        users.changePassword(user.id, password);
      } catch (e) {
        console.warn('Auto-upgrade password hash error:', e.message);
      }
      return true;
    }
    return false;
  },
  changePassword(userId, newPassword) {
    const passwordHash = hashPassword(newPassword);
    runSql('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
  }
};

function resolveValidGroupId(userId, groupId, quizType = null) {
  if (groupId === null || groupId === undefined || groupId === '' || groupId === 'null') return null;
  const parsedId = Number(groupId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) return null;
  const group = queryOne('SELECT * FROM quiz_groups WHERE id = ? AND user_id = ?', [parsedId, userId]);
  if (!group) return null;

  if (quizType && group.mode !== 'all' && group.mode !== quizType) {
    db.run("UPDATE quiz_groups SET mode = 'all', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [parsedId]);
    ensureWrongQuizzesForGroup(parsedId, false);
  }
  return parsedId;
}

// Quiz Groups CRUD
const quizGroups = {
  getAllForUser(userId) {
    return queryAll(`
      SELECT g.*,
             (SELECT COUNT(*) FROM quizzes q WHERE q.group_id = g.id AND q.user_id = g.user_id AND q.is_pinned = 0 AND q.quiz_type = 'question') as question_quiz_count,
             (SELECT COUNT(*) FROM quizzes q WHERE q.group_id = g.id AND q.user_id = g.user_id AND q.is_pinned = 0 AND q.quiz_type = 'vocabulary') as vocab_quiz_count,
             (SELECT COUNT(*) FROM quizzes q WHERE q.group_id = g.id AND q.user_id = g.user_id AND q.is_pinned = 0) as total_quiz_count
      FROM quiz_groups g
      WHERE g.user_id = ?
      ORDER BY g.created_at DESC, g.id DESC
    `, [userId]);
  },

  getById(id) {
    return queryOne('SELECT * FROM quiz_groups WHERE id = ?', [id]);
  },

  create(userId, name, description = '', mode = 'all') {
    const cleanMode = ['all', 'question', 'vocabulary'].includes(mode) ? mode : 'all';
    db.run(
      'INSERT INTO quiz_groups (user_id, name, description, mode) VALUES (?, ?, ?, ?)',
      [userId, name, description, cleanMode]
    );
    const result = queryOne('SELECT last_insert_rowid() as id');
    const groupId = result ? result.id : null;
    if (groupId) {
      ensureWrongQuizzesForGroup(groupId, false);
    }
    saveDatabase();
    return groupId ? this.getById(groupId) : null;
  },

  update(id, userId, name, description = '', mode = 'all') {
    const existing = queryOne('SELECT * FROM quiz_groups WHERE id = ? AND user_id = ?', [id, userId]);
    if (!existing) return null;
    const cleanMode = ['all', 'question', 'vocabulary'].includes(mode) ? mode : existing.mode;
    db.run(
      'UPDATE quiz_groups SET name = ?, description = ?, mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [name, description, cleanMode, id, userId]
    );
    ensureWrongQuizzesForGroup(id, false);
    saveDatabase();
    return this.getById(id);
  },

  delete(id, userId) {
    const existing = queryOne('SELECT * FROM quiz_groups WHERE id = ? AND user_id = ?', [id, userId]);
    if (!existing) return false;

    db.run('UPDATE quizzes SET group_id = NULL WHERE group_id = ? AND user_id = ? AND is_pinned = 0', [id, userId]);

    const pinnedQuizzes = queryAll('SELECT id FROM quizzes WHERE group_id = ? AND user_id = ? AND is_pinned = 1', [id, userId]);
    for (const pq of pinnedQuizzes) {
      db.run('DELETE FROM questions WHERE quiz_id = ?', [pq.id]);
      db.run('DELETE FROM game_sessions WHERE quiz_id = ?', [pq.id]);
      db.run('DELETE FROM quizzes WHERE id = ?', [pq.id]);
    }

    db.run('DELETE FROM quiz_groups WHERE id = ? AND user_id = ?', [id, userId]);
    saveDatabase();
    return true;
  },

  addQuizzes(groupId, userId, quizIds = []) {
    const group = queryOne('SELECT * FROM quiz_groups WHERE id = ? AND user_id = ?', [groupId, userId]);
    if (!group) return null;

    const ids = Array.isArray(quizIds) ? quizIds.map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
    let needsAllMode = false;

    for (const qId of ids) {
      const quiz = queryOne('SELECT id, quiz_type, is_pinned FROM quizzes WHERE id = ? AND user_id = ?', [qId, userId]);
      if (quiz && quiz.is_pinned !== 1) {
        db.run('UPDATE quizzes SET group_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [groupId, qId, userId]);
        if (group.mode !== 'all' && group.mode !== (quiz.quiz_type || 'question')) {
          needsAllMode = true;
        }
      }
    }

    if (needsAllMode) {
      db.run("UPDATE quiz_groups SET mode = 'all', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [groupId]);
    }
    ensureWrongQuizzesForGroup(groupId, false);
    saveDatabase();
    return this.getById(groupId);
  },

  syncQuizzes(groupId, userId, quizIds = [], quizTypeFilter = null) {
    const group = queryOne('SELECT * FROM quiz_groups WHERE id = ? AND user_id = ?', [groupId, userId]);
    if (!group) return null;

    const targetIds = new Set(
      (Array.isArray(quizIds) ? quizIds : []).map(Number).filter(n => Number.isInteger(n) && n > 0)
    );

    const currentInGroup = queryAll(
      quizTypeFilter
        ? 'SELECT id FROM quizzes WHERE group_id = ? AND user_id = ? AND is_pinned = 0 AND quiz_type = ?'
        : 'SELECT id FROM quizzes WHERE group_id = ? AND user_id = ? AND is_pinned = 0',
      quizTypeFilter ? [groupId, userId, quizTypeFilter] : [groupId, userId]
    );

    for (const q of currentInGroup) {
      if (!targetIds.has(q.id)) {
        db.run('UPDATE quizzes SET group_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [q.id, userId]);
      }
    }

    return this.addQuizzes(groupId, userId, Array.from(targetIds));
  }
};

// Quiz CRUD
const quizzes = {
  getAll() {
    return queryAll('SELECT * FROM quizzes');
  },

  getAllForUser(userId) {
    return queryAll(`
      SELECT q.*,
             g.name as group_name,
             (SELECT COUNT(*) FROM questions qu WHERE qu.quiz_id = q.id) as question_count 
      FROM quizzes q
      LEFT JOIN quiz_groups g ON q.group_id = g.id
      WHERE q.user_id = ? 
      ORDER BY q.is_pinned DESC, q.created_at DESC
    `, [userId]);
  },

  getPublicQuizzes(searchQuery = '') {
    if (searchQuery) {
      const q = `%${searchQuery}%`;
      return queryAll(`
        SELECT q.*, u.username as owner_name,
               (SELECT COUNT(*) FROM questions qu WHERE qu.quiz_id = q.id) as question_count
        FROM quizzes q
        JOIN users u ON q.user_id = u.id
        WHERE q.visibility = 'public' AND (q.title LIKE ? OR q.description LIKE ?)
        ORDER BY q.created_at DESC
      `, [q, q]);
    }
    return queryAll(`
      SELECT q.*, u.username as owner_name,
             (SELECT COUNT(*) FROM questions qu WHERE qu.quiz_id = q.id) as question_count
      FROM quizzes q
      JOIN users u ON q.user_id = u.id
      WHERE q.visibility = 'public'
      ORDER BY q.created_at DESC
    `);
  },

  getById(id) {
    return queryOne('SELECT * FROM quizzes WHERE id = ?', [id]);
  },

  getByCode(code, userId = null) {
    const quiz = queryOne('SELECT * FROM quizzes WHERE code = ?', [code]);
    if (!quiz) return null;
    
    // Privacy check:
    // If Private, only owner can access
    if (quiz.visibility === 'private') {
      if (userId && Number(quiz.user_id) === Number(userId)) {
        return quiz;
      }
      return null; // Access denied for private quiz
    }

    // Unlisted or Public is accessible via code
    return quiz;
  },

  create(userId, code, title, description, quizType = 'question', vocabLang = null, meaningLang = null, visibility = 'private', groupId = null) {
    const validGroupId = resolveValidGroupId(userId, groupId, quizType);
    db.run(
      'INSERT INTO quizzes (user_id, group_id, code, title, description, quiz_type, vocab_lang, meaning_lang, visibility) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, validGroupId, code, title, description, quizType, vocabLang, meaningLang, visibility]
    );
    const result = queryOne('SELECT last_insert_rowid() as id');
    const insertedId = result ? result.id : null;
    saveDatabase();
    if (!insertedId) {
      const quiz = queryOne('SELECT id FROM quizzes WHERE code = ?', [code]);
      return quiz ? quiz.id : null;
    }
    return insertedId;
  },

  update(id, userId, title, description, quizType = 'question', vocabLang = null, meaningLang = null, visibility = 'private', groupId = undefined) {
    const existing = queryOne('SELECT * FROM quizzes WHERE id = ? AND user_id = ?', [id, userId]);
    if (!existing) return;

    let nextGroupId = existing.group_id || null;
    let nextVisibility = visibility;
    if (existing.is_pinned === 1) {
      nextGroupId = existing.group_id || null;
      nextVisibility = existing.visibility || 'private';
    } else if (groupId !== undefined) {
      nextGroupId = resolveValidGroupId(userId, groupId, quizType || existing.quiz_type);
    }

    runSql(
      'UPDATE quizzes SET title = ?, description = ?, quiz_type = ?, vocab_lang = ?, meaning_lang = ?, visibility = ?, group_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [title, description, quizType, vocabLang, meaningLang, nextVisibility, nextGroupId, id, userId]
    );
  },

  setGroup(id, userId, groupId = null) {
    const existing = queryOne('SELECT * FROM quizzes WHERE id = ? AND user_id = ?', [id, userId]);
    if (!existing || existing.is_pinned === 1) return null;
    const validGroupId = resolveValidGroupId(userId, groupId, existing.quiz_type);
    runSql(
      'UPDATE quizzes SET group_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [validGroupId, id, userId]
    );
    return this.getById(id);
  },

  delete(id, userId) {
    // Check ownership and prevent deleting pinned wrong-item quizzes directly
    const quiz = queryOne('SELECT id, is_pinned FROM quizzes WHERE id = ? AND user_id = ?', [id, userId]);
    if (!quiz || quiz.is_pinned === 1) return false;
    
    runSql('DELETE FROM questions WHERE quiz_id = ?', [id]);
    runSql('DELETE FROM game_sessions WHERE quiz_id = ?', [id]);
    runSql('DELETE FROM quizzes WHERE id = ?', [id]);
    return true;
  },

  cloneToUser(quizId, targetUserId) {
    const original = queryOne('SELECT * FROM quizzes WHERE id = ?', [quizId]);
    if (!original) return null;

    // Defense-in-depth: only allow cloning public quizzes or quizzes owned by the user
    if (original.visibility !== 'public' && Number(original.user_id) !== Number(targetUserId)) {
      return null;
    }

    const newCode = generateUniqueCode();
    const newTitle = `${original.title} (Sao chép)`;
    const newQuizId = quizzes.create(
      targetUserId,
      newCode,
      newTitle,
      original.description,
      original.quiz_type,
      original.vocab_lang,
      original.meaning_lang,
      'private'
    );

    const origQuestions = questions.getByQuizId(quizId);
    if (origQuestions && origQuestions.length > 0) {
      bulkInsertQuestions(newQuizId, origQuestions);
    }
    return newQuizId;
  }
};

// Question CRUD
const questions = {
  getByQuizId(quizId) {
    return queryAll('SELECT * FROM questions WHERE quiz_id = ? ORDER BY order_index ASC', [quizId]);
  },

  getById(id) {
    return queryOne('SELECT * FROM questions WHERE id = ?', [id]);
  },

  create(quizId, questionText, correctAnswer, imagePath, audioPath, orderIndex, ipa = null, questionType = 'fill') {
    db.run(
      'INSERT INTO questions (quiz_id, question_text, correct_answer, image_path, audio_path, order_index, ipa, question_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [quizId, questionText, correctAnswer, imagePath, audioPath, orderIndex, ipa, questionType]
    );
    const result = queryOne('SELECT last_insert_rowid() as id');
    const insertedId = result ? result.id : null;
    saveDatabase();
    return insertedId;
  },

  update(id, questionText, correctAnswer, imagePath, audioPath, ipa = null, questionType = 'fill') {
    runSql(
      'UPDATE questions SET question_text = ?, correct_answer = ?, image_path = ?, audio_path = ?, ipa = ?, question_type = ? WHERE id = ?',
      [questionText, correctAnswer, imagePath, audioPath, ipa, questionType, id]
    );
  },

  delete(id) {
    runSql('DELETE FROM questions WHERE id = ?', [id]);
  },

  deleteByQuizId(quizId) {
    runSql('DELETE FROM questions WHERE quiz_id = ?', [quizId]);
  },

  getMaxOrder(quizId) {
    const result = queryOne('SELECT MAX(order_index) as max_order FROM questions WHERE quiz_id = ?', [quizId]);
    return result ? result.max_order : -1;
  },
};

// Bulk insert questions
function bulkInsertQuestions(quizId, questionList) {
  let orderIndex = 0;
  for (const q of questionList) {
    db.run(
      'INSERT INTO questions (quiz_id, question_text, correct_answer, image_path, audio_path, order_index, ipa, question_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [quizId, q.question_text, q.correct_answer, q.image_path || null, q.audio_path || null, orderIndex++, q.ipa || null, q.question_type || 'fill']
    );
  }
  saveDatabase();
}

// Game Sessions CRUD (Folder -> Question Type files)
const sessions = {
  getByUserGroupedByQuiz(userId) {
    const rows = queryAll(`
      SELECT s.*, q.title as quiz_title, q.quiz_type, q.vocab_lang, q.meaning_lang, q.code as quiz_code, q.group_id, g.name as group_name
      FROM game_sessions s
      JOIN quizzes q ON s.quiz_id = q.id
      LEFT JOIN quiz_groups g ON q.group_id = g.id
      WHERE s.user_id = ?
      ORDER BY s.updated_at DESC
    `, [userId]);

    // Group by quiz
    const groupsMap = new Map();
    for (const r of rows) {
      if (!groupsMap.has(r.quiz_id)) {
        groupsMap.set(r.quiz_id, {
          quiz_id: r.quiz_id,
          quiz_title: r.quiz_title,
          quiz_code: r.quiz_code,
          quiz_type: r.quiz_type,
          vocab_lang: r.vocab_lang,
          meaning_lang: r.meaning_lang,
          group_id: r.group_id || null,
          group_name: r.group_name || null,
          sessions: []
        });
      }

      let parsedData = {};
      try {
        parsedData = JSON.parse(r.session_data);
      } catch (e) {}

      groupsMap.get(r.quiz_id).sessions.push({
        session_id: r.id,
        qtype: r.qtype,
        updated_at: r.updated_at,
        current_index: parsedData.currentQuestionIndex || 0,
        total_questions: (parsedData.queue && parsedData.queue.length > 0) ? parsedData.queue.length : (parsedData.questions ? parsedData.questions.length : 0),
        score: parsedData.score || 0,
        wrong_count: parsedData.wrongCount || 0,
        mode: parsedData.mode || 'mcq',
        session_data: parsedData
      });
    }

    return Array.from(groupsMap.values());
  },

  getAllForUser(userId) {
    return this.getByUserGroupedByQuiz(userId);
  },

  getOne(userId, quizId, qtype) {
    return queryOne('SELECT * FROM game_sessions WHERE user_id = ? AND quiz_id = ? AND qtype = ?', [userId, quizId, qtype]);
  },

  save(userId, quizId, qtype, sessionDataObj) {
    const dataStr = typeof sessionDataObj === 'string' ? sessionDataObj : JSON.stringify(sessionDataObj);
    const existing = queryOne('SELECT id FROM game_sessions WHERE user_id = ? AND quiz_id = ? AND qtype = ?', [userId, quizId, qtype]);
    if (existing) {
      runSql('UPDATE game_sessions SET session_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [dataStr, existing.id]);
    } else {
      runSql('INSERT INTO game_sessions (user_id, quiz_id, qtype, session_data) VALUES (?, ?, ?, ?)', [userId, quizId, qtype, dataStr]);
    }
  },

  delete(userId, quizId, qtype) {
    if (qtype === 'all') {
      runSql('DELETE FROM game_sessions WHERE user_id = ? AND quiz_id = ?', [userId, quizId]);
    } else {
      runSql('DELETE FROM game_sessions WHERE user_id = ? AND quiz_id = ? AND qtype = ?', [userId, quizId, qtype]);

      // Clean up target qtype results from aggregate 'all' session in DB if present
      const allSession = queryOne('SELECT id, session_data FROM game_sessions WHERE user_id = ? AND quiz_id = ? AND qtype = ?', [userId, quizId, 'all']);
      if (allSession && allSession.session_data) {
        try {
          const parsed = JSON.parse(allSession.session_data);
          if (parsed && Array.isArray(parsed.results)) {
            const cleanedResults = parsed.results.filter(r => (r.questionType || r.question_type || r.question?.question_type) !== qtype);
            if (cleanedResults.length === 0) {
              runSql('DELETE FROM game_sessions WHERE id = ?', [allSession.id]);
            } else {
              parsed.results = cleanedResults;
              parsed.currentIndex = Math.min(cleanedResults.length, parsed.currentIndex || 0);
              runSql('UPDATE game_sessions SET session_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(parsed), allSession.id]);
            }
          }
        } catch (e) {}
      }
    }
  },

  deleteById(id, userId) {
    const existing = queryOne('SELECT quiz_id, qtype FROM game_sessions WHERE id = ? AND user_id = ?', [id, userId]);
    if (existing) {
      this.delete(userId, existing.quiz_id, existing.qtype);
    }
    return existing;
  }
};

const userSessions = {
  save(token, userId, username) {
    runSql('INSERT OR REPLACE INTO user_sessions (token, user_id, username) VALUES (?, ?, ?)', [token, userId, username]);
  },
  get(token) {
    const row = queryOne('SELECT token, user_id, username FROM user_sessions WHERE token = ?', [token]);
    if (row) {
      return { userId: row.user_id, username: row.username };
    }
    return null;
  },
  delete(token) {
    runSql('DELETE FROM user_sessions WHERE token = ?', [token]);
  },
  deleteByUser(userId) {
    runSql('DELETE FROM user_sessions WHERE user_id = ?', [userId]);
  }
};

const userSettings = {
  getByUserId(userId) {
    const row = queryOne('SELECT settings_data FROM user_settings WHERE user_id = ?', [userId]);
    if (row && row.settings_data) {
      try {
        return JSON.parse(row.settings_data);
      } catch (e) {}
    }
    return null;
  },
  save(userId, settingsObj) {
    const dataStr = typeof settingsObj === 'string' ? settingsObj : JSON.stringify(settingsObj);
    const existing = queryOne('SELECT user_id FROM user_settings WHERE user_id = ?', [userId]);
    if (existing) {
      runSql('UPDATE user_settings SET settings_data = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?', [dataStr, userId]);
    } else {
      runSql('INSERT INTO user_settings (user_id, settings_data) VALUES (?, ?)', [userId, dataStr]);
    }
  }
};

module.exports = {
  initDatabase,
  generateUniqueCode,
  users,
  groups: quizGroups,
  quizzes,
  questions,
  sessions,
  settings: userSettings,
  userSessions,
  bulkInsertQuestions,
  ensureWrongQuiz,
  ensureWrongQuizForUser,
  ensureWrongQuizzesForGroup
};
