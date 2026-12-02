const express = require('express');
const { groups } = require('../database');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth);

router.get('/', (req, res) => {
  try {
    const userGroups = groups.getAllForUser(req.user.userId);
    res.json(userGroups);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', (req, res) => {
  try {
    const { name, description = '', mode = 'all', quizIds = [] } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ error: 'Tên nhóm là bắt buộc' });
    }
    const created = groups.create(req.user.userId, cleanName, String(description || '').trim(), mode);
    if (!created) {
      return res.status(500).json({ error: 'Không thể tạo nhóm' });
    }
    if (Array.isArray(quizIds) && quizIds.length > 0) {
      groups.addQuizzes(created.id, req.user.userId, quizIds);
    }
    const fresh = groups.getAllForUser(req.user.userId).find(g => g.id === created.id) || created;
    res.status(201).json(fresh);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', (req, res) => {
  try {
    const groupId = parseInt(req.params.id, 10);
    const { name, description = '', mode = 'all' } = req.body;
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ error: 'Tên nhóm là bắt buộc' });
    }
    const updated = groups.update(groupId, req.user.userId, cleanName, String(description || '').trim(), mode);
    if (!updated) {
      return res.status(403).json({ error: 'Bạn không có quyền sửa nhóm này' });
    }
    const fresh = groups.getAllForUser(req.user.userId).find(g => g.id === groupId) || updated;
    res.json(fresh);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', (req, res) => {
  try {
    const groupId = parseInt(req.params.id, 10);
    const deleted = groups.delete(groupId, req.user.userId);
    if (!deleted) {
      return res.status(403).json({ error: 'Không thể xóa nhóm này' });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add one or more quizzes into a group (keeps existing quizzes in group)
router.post('/:id/quizzes', (req, res) => {
  try {
    const groupId = parseInt(req.params.id, 10);
    const { quizIds = [] } = req.body;
    const updated = groups.addQuizzes(groupId, req.user.userId, quizIds);
    if (!updated) {
      return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa nhóm này' });
    }
    const fresh = groups.getAllForUser(req.user.userId).find(g => g.id === groupId) || updated;
    res.json({ success: true, group: fresh });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sync selected quizzes in a group (assign checked, unassign unchecked)
router.put('/:id/quizzes', (req, res) => {
  try {
    const groupId = parseInt(req.params.id, 10);
    const { quizIds = [], quizType = null } = req.body;
    const updated = groups.syncQuizzes(groupId, req.user.userId, quizIds, quizType || null);
    if (!updated) {
      return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa nhóm này' });
    }
    const fresh = groups.getAllForUser(req.user.userId).find(g => g.id === groupId) || updated;
    res.json({ success: true, group: fresh });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
