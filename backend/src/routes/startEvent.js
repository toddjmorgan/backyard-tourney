const express = require('express');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');
const { startEvent } = require('../services/startEvent');

const router = express.Router({ mergeParams: true });

router.post('/', requireAdmin, async (req, res) => {
  // Verify event exists and belongs to this admin
  const { rows: eventRows } = await query(
    `SELECT admin_id FROM events WHERE id = $1`,
    [req.params.id]
  );
  if (eventRows.length === 0 || eventRows[0].admin_id !== req.adminId) {
    return res.status(404).json({ error: 'Event not found' });
  }

  try {
    await startEvent(req.params.id);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  res.json({ ok: true });
});

module.exports = router;
