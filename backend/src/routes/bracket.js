const express = require('express');
const { query } = require('../db/pool');

const router = express.Router({ mergeParams: true });

router.get('/', async (req, res) => {
  const eventId = req.params.id;
  const { rows: eventRows } = await query(`SELECT format FROM events WHERE id = $1`, [eventId]);
  if (eventRows.length === 0) return res.status(404).json({ error: 'Event not found' });

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );

  let standings = null;
  if (eventRows[0].format === 'round_robin') {
    const confirmed = matches.filter((m) => m.status === 'confirmed' && !m.bye);
    const byTeam = new Map();
    const ensure = (teamId) => {
      if (!byTeam.has(teamId)) byTeam.set(teamId, { teamId, wins: 0, losses: 0, pointDifferential: 0 });
      return byTeam.get(teamId);
    };
    for (const m of confirmed) {
      const a = ensure(m.team_a_id);
      const b = ensure(m.team_b_id);
      a.pointDifferential += m.team_a_score - m.team_b_score;
      b.pointDifferential += m.team_b_score - m.team_a_score;
      if (m.winner_team_id === m.team_a_id) { a.wins++; b.losses++; } else { b.wins++; a.losses++; }
    }
    standings = [...byTeam.values()].sort(
      (x, y) => y.wins - x.wins || y.pointDifferential - x.pointDifferential
    );
  }

  res.json({ matches, standings });
});

module.exports = router;
