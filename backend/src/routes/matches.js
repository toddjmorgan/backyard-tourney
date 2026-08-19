const express = require('express');
const { requirePlayer, requireAdmin } = require('../auth/middleware');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../services/scoring');
const { query } = require('../db/pool');

const router = express.Router();

async function teamIdForPlayer(playerId) {
  const { rows } = await query(`SELECT team_id FROM players WHERE id = $1`, [playerId]);
  return rows[0]?.team_id;
}

// Verify the match exists and belongs to the requesting player's event.
// Without this, a player in one event could act on a match id belonging to
// a different event just by guessing/knowing its numeric id.
async function matchInPlayerEvent(matchId, eventId) {
  const { rows } = await query(`SELECT event_id FROM matches WHERE id = $1`, [matchId]);
  if (rows.length === 0 || rows[0].event_id !== eventId) return false;
  return true;
}

router.post('/:id/report', requirePlayer, async (req, res) => {
  if (!(await matchInPlayerEvent(req.params.id, req.eventId))) {
    return res.status(404).json({ error: 'Match not found' });
  }
  const { teamAScore, teamBScore } = req.body;
  const teamId = await teamIdForPlayer(req.playerId);
  try {
    await reportScore(req.params.id, teamId, teamAScore, teamBScore);
    res.json({ ok: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

router.post('/:id/confirm', requirePlayer, async (req, res) => {
  if (!(await matchInPlayerEvent(req.params.id, req.eventId))) {
    return res.status(404).json({ error: 'Match not found' });
  }
  const teamId = await teamIdForPlayer(req.playerId);
  try {
    await confirmScore(req.params.id, teamId);
    res.json({ ok: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

router.post('/:id/dispute', requirePlayer, async (req, res) => {
  if (!(await matchInPlayerEvent(req.params.id, req.eventId))) {
    return res.status(404).json({ error: 'Match not found' });
  }
  const teamId = await teamIdForPlayer(req.playerId);
  try {
    await disputeScore(req.params.id, teamId);
    res.json({ ok: true });
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

module.exports = router;

const adminRouter = express.Router();

// Verify the match's event belongs to the requesting admin, following the
// same ownership pattern established in events.js, teams.js, startEvent.js.
async function matchOwnedByAdmin(matchId, adminId) {
  const { rows } = await query(
    `SELECT events.admin_id FROM matches
     JOIN events ON events.id = matches.event_id
     WHERE matches.id = $1`,
    [matchId]
  );
  if (rows.length === 0 || rows[0].admin_id !== adminId) return false;
  return true;
}

adminRouter.post('/:id/override', requireAdmin, async (req, res) => {
  if (!(await matchOwnedByAdmin(req.params.id, req.adminId))) {
    return res.status(404).json({ error: 'Match not found' });
  }
  const { teamAScore, teamBScore, winnerTeamId } = req.body;
  await overrideScore(req.params.id, teamAScore, teamBScore, winnerTeamId);
  res.json({ ok: true });
});
module.exports.adminRouter = adminRouter;
