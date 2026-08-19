const express = require('express');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');

const router = express.Router({ mergeParams: true });

router.post('/', requireAdmin, async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const { rows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`,
    [req.params.id, name]
  );
  res.json({ id: rows[0].id });
});

router.post('/:teamId/assign', requireAdmin, async (req, res) => {
  const { playerId } = req.body;
  if (!playerId) return res.status(400).json({ error: 'playerId is required' });
  await query(
    `UPDATE players SET team_id = $1 WHERE id = $2 AND event_id = $3`,
    [req.params.teamId, playerId, req.params.id]
  );
  res.json({ ok: true });
});

module.exports = router;
