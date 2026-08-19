const express = require('express');
const crypto = require('crypto');
const { query } = require('../db/pool');
const { requireAdmin } = require('../auth/middleware');

const router = express.Router();

function generateJoinCode() {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

router.post('/', requireAdmin, async (req, res) => {
  const { name, sportLabel, format, winConditionLabel } = req.body;
  if (!name || !sportLabel || !['round_robin', 'single_elim'].includes(format)) {
    return res.status(400).json({ error: 'name, sportLabel, and a valid format are required' });
  }
  const joinCode = generateJoinCode();
  const { rows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code, win_condition_label)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, join_code`,
    [req.adminId, name, sportLabel, format, joinCode, winConditionLabel || '']
  );
  res.json({ id: rows[0].id, joinCode: rows[0].join_code });
});

router.get('/:id', requireAdmin, async (req, res) => {
  const { rows } = await query(`SELECT * FROM events WHERE id = $1`, [req.params.id]);
  if (rows.length === 0 || rows[0].admin_id !== req.adminId) {
    return res.status(404).json({ error: 'Event not found' });
  }
  res.json(rows[0]);
});

router.get('/:id/players', async (req, res) => {
  const { rows } = await query(`SELECT id, name, team_id FROM players WHERE event_id = $1`, [req.params.id]);
  res.json(rows);
});

router.post('/:id/join', async (req, res) => {
  const { joinCode, name, expoPushToken } = req.body;
  if (!joinCode || !name) return res.status(400).json({ error: 'joinCode and name are required' });

  const { rows: eventRows } = await query(
    `SELECT id FROM events WHERE id = $1 AND join_code = $2`,
    [req.params.id, joinCode]
  );
  if (eventRows.length === 0) return res.status(404).json({ error: 'Event or join code not found' });

  const deviceSessionToken = crypto.randomBytes(24).toString('hex');
  const { rows } = await query(
    `INSERT INTO players (event_id, name, device_session_token, expo_push_token) VALUES ($1, $2, $3, $4) RETURNING id`,
    [req.params.id, name, deviceSessionToken, expoPushToken || null]
  );
  res.json({ playerId: rows[0].id, deviceSessionToken });
});

module.exports = router;
