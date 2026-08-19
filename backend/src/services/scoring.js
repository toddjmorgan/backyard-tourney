const { query } = require('../db/pool');
const { sendPushToPlayers, playerIdsForTeam, notifyIfMatchReady } = require('./push');

async function advanceWinner(matchId) {
  const { rows } = await query(
    `SELECT winner_team_id, next_match_id FROM matches WHERE id = $1`,
    [matchId]
  );
  const { winner_team_id: winnerTeamId, next_match_id: nextMatchId } = rows[0];
  if (!nextMatchId) return;

  const { rows: nextMatchRows } = await query(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [nextMatchId]
  );
  const { team_a_id: teamAId } = nextMatchRows[0];
  if (teamAId === null) {
    await query(`UPDATE matches SET team_a_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  } else {
    await query(`UPDATE matches SET team_b_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  }

  try {
    await notifyIfMatchReady(nextMatchId);
  } catch (err) {
    // The slot-filling UPDATE above already succeeded; a push failure here
    // must not make advanceWinner (and therefore confirmScore/overrideScore)
    // look like it failed, or a caller could retry an already-successful
    // confirm/override and double-advance the winner into the next match.
    console.error(`notifyIfMatchReady failed for match ${nextMatchId}:`, err);
  }
}

async function reportScore(matchId, reportingTeamId, teamAScore, teamBScore) {
  const { rows } = await query(
    `SELECT event_id, team_a_id, team_b_id FROM matches WHERE id = $1`,
    [matchId]
  );
  const { event_id: eventId, team_a_id: teamAId, team_b_id: teamBId } = rows[0];
  const otherTeamId = teamAId === reportingTeamId ? teamBId : teamAId;

  await query(
    `UPDATE matches SET team_a_score = $1, team_b_score = $2, status = 'awaiting_confirmation', reported_by_team_id = $3
     WHERE id = $4`,
    [teamAScore, teamBScore, reportingTeamId, matchId]
  );

  try {
    await sendPushToPlayers(
      await playerIdsForTeam(otherTeamId),
      'Score submitted',
      'Confirm the reported score',
      { eventId }
    );
  } catch (err) {
    // The score UPDATE above already succeeded; a push failure here must not
    // make reportScore look like it failed to its caller.
    console.error(`sendPushToPlayers failed for match ${matchId}:`, err);
  }
}

async function confirmScore(matchId, confirmingTeamId) {
  const { rows } = await query(
    `SELECT team_a_id, team_b_id, team_a_score, team_b_score, reported_by_team_id
     FROM matches WHERE id = $1`,
    [matchId]
  );
  const match = rows[0];
  if (match.reported_by_team_id === confirmingTeamId) {
    throw new Error('The reporting team cannot confirm its own score');
  }
  const winnerTeamId = match.team_a_score > match.team_b_score ? match.team_a_id : match.team_b_id;
  await query(
    `UPDATE matches SET status = 'confirmed', winner_team_id = $1 WHERE id = $2`,
    [winnerTeamId, matchId]
  );
  await advanceWinner(matchId);
}

async function disputeScore(matchId) {
  await query(`UPDATE matches SET status = 'disputed' WHERE id = $1`, [matchId]);
}

async function overrideScore(matchId, teamAScore, teamBScore, winnerTeamId) {
  await query(
    `UPDATE matches SET team_a_score = $1, team_b_score = $2, status = 'confirmed', winner_team_id = $3
     WHERE id = $4`,
    [teamAScore, teamBScore, winnerTeamId, matchId]
  );
  await advanceWinner(matchId);
}

module.exports = { reportScore, confirmScore, disputeScore, overrideScore };
