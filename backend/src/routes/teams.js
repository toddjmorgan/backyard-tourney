const express = require('express');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');

const router = express.Router({ mergeParams: true });

router.get('/', async (req, res) => {
  const { rows } = await query(`SELECT id, name FROM teams WHERE event_id = $1`, [req.params.id]);
  res.json(rows);
});

router.post('/', requireAdmin, async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });

  // Verify event exists and belongs to this admin
  const { rows: eventRows } = await query(
    `SELECT admin_id FROM events WHERE id = $1`,
    [req.params.id]
  );
  if (eventRows.length === 0 || eventRows[0].admin_id !== req.adminId) {
    return res.status(404).json({ error: 'Event not found' });
  }

  const { rows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`,
    [req.params.id, name]
  );
  res.json({ id: rows[0].id });
});

router.post('/:teamId/assign', requireAdmin, async (req, res) => {
  const { playerId } = req.body;
  if (!playerId) return res.status(400).json({ error: 'playerId is required' });

  // Verify event exists and belongs to this admin
  const { rows: eventRows } = await query(
    `SELECT admin_id FROM events WHERE id = $1`,
    [req.params.id]
  );
  if (eventRows.length === 0 || eventRows[0].admin_id !== req.adminId) {
    return res.status(404).json({ error: 'Event not found' });
  }

  // Verify team belongs to this event
  const { rows: teamRows } = await query(
    `SELECT id FROM teams WHERE id = $1 AND event_id = $2`,
    [req.params.teamId, req.params.id]
  );
  if (teamRows.length === 0) {
    return res.status(404).json({ error: 'Team not found' });
  }

  await query(
    `UPDATE players SET team_id = $1 WHERE id = $2 AND event_id = $3`,
    [req.params.teamId, playerId, req.params.id]
  );
  res.json({ ok: true });
});

module.exports = router;
