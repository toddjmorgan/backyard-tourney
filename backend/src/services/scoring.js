const { query } = require('../db/pool');
const { sendPushToPlayers, sendPushToToken, playerIdsForTeam, notifyIfMatchReady } = require('./push');

// `queryFn` lets callers that need this to participate in a wider transaction
// (startEvent.js's bye-advancement pass) pass in a transaction-bound
// client.query instead of the module-level `query`, which auto-commits on
// its own separate connection. `notify` lets those same transactional
// callers defer the readiness push until after the transaction commits —
// notifyIfMatchReady reads via the module-level `query`/pool (a separate
// connection), so calling it while the slot-filling UPDATE above is still
// uncommitted would read stale (pre-update) data and could wrongly skip a
// notification. Returns the next match id (or null) so a deferring caller
// can notify it later, once committed.
async function advanceWinner(matchId, { queryFn = query, notify = true } = {}) {
  const { rows } = await queryFn(
    `SELECT winner_team_id, next_match_id FROM matches WHERE id = $1`,
    [matchId]
  );
  const { winner_team_id: winnerTeamId, next_match_id: nextMatchId } = rows[0];
  if (!nextMatchId) return null;

  const { rows: nextMatchRows } = await queryFn(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [nextMatchId]
  );
  const { team_a_id: teamAId } = nextMatchRows[0];
  if (teamAId === null) {
    await queryFn(`UPDATE matches SET team_a_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  } else {
    await queryFn(`UPDATE matches SET team_b_id = $1 WHERE id = $2`, [winnerTeamId, nextMatchId]);
  }

  if (!notify) return nextMatchId;

  try {
    await notifyIfMatchReady(nextMatchId);
  } catch (err) {
    // The slot-filling UPDATE above already succeeded; a push failure here
    // must not make advanceWinner (and therefore confirmScore/overrideScore)
    // look like it failed, or a caller could retry an already-successful
    // confirm/override and double-advance the winner into the next match.
    console.error(`notifyIfMatchReady failed for match ${nextMatchId}:`, err);
  }
  return nextMatchId;
}

// The route layer already checks the match belongs to the acting player's
// event, but not that the player's own team is actually one of the two
// teams playing it — without this, any joined player (even one on a third,
// unrelated team, or with no team assigned at all) could report/confirm/
// dispute any match in their own event just by knowing its id.
function assertTeamInMatch(teamAId, teamBId, actingTeamId) {
  if (actingTeamId == null || (actingTeamId !== teamAId && actingTeamId !== teamBId)) {
    throw new Error('Team is not part of this match');
  }
}

// A next-round match gets its team_a_id filled in as soon as a bye winner
// (or an earlier-finishing side) advances into it, but its other slot stays
// null until the feeding match on that side is actually played and
// confirmed. Without this guard, `assertTeamInMatch` alone lets the already-
// present team act on the match (report/confirm/dispute) against a nonexistent
// opponent — reportScore in particular is the entry point that matters, since
// a match starts as 'pending' before any status exists to confirm/dispute.
function assertBothSlotsFilled(teamAId, teamBId) {
  if (teamAId == null || teamBId == null) {
    throw new Error('Match is not ready — waiting for both teams to be determined');
  }
}

async function reportScore(matchId, reportingTeamId, teamAScore, teamBScore) {
  const { rows } = await query(
    `SELECT event_id, team_a_id, team_b_id FROM matches WHERE id = $1`,
    [matchId]
  );
  const { event_id: eventId, team_a_id: teamAId, team_b_id: teamBId } = rows[0];
  assertTeamInMatch(teamAId, teamBId, reportingTeamId);
  assertBothSlotsFilled(teamAId, teamBId);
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
  assertTeamInMatch(match.team_a_id, match.team_b_id, confirmingTeamId);
  assertBothSlotsFilled(match.team_a_id, match.team_b_id);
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

async function disputeScore(matchId, disputingTeamId) {
  const { rows: matchRows } = await query(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [matchId]
  );
  assertTeamInMatch(matchRows[0].team_a_id, matchRows[0].team_b_id, disputingTeamId);
  assertBothSlotsFilled(matchRows[0].team_a_id, matchRows[0].team_b_id);

  await query(`UPDATE matches SET status = 'disputed' WHERE id = $1`, [matchId]);

  try {
    const { rows } = await query(
      `SELECT a.expo_push_token FROM events e
       JOIN admins a ON a.id = e.admin_id
       JOIN matches m ON m.event_id = e.id
       WHERE m.id = $1`,
      [matchId]
    );
    const expoPushToken = rows[0]?.expo_push_token;
    if (expoPushToken) {
      await sendPushToToken(expoPushToken, 'Score disputed', 'A team disputed a reported score', { matchId });
    }
  } catch (err) {
    // The status UPDATE above already succeeded; a push failure here must
    // not make disputeScore look like it failed to its caller.
    console.error(`sendPushToToken failed for disputed match ${matchId}:`, err);
  }
}

async function overrideScore(matchId, teamAScore, teamBScore, winnerTeamId) {
  await query(
    `UPDATE matches SET team_a_score = $1, team_b_score = $2, status = 'confirmed', winner_team_id = $3
     WHERE id = $4`,
    [teamAScore, teamBScore, winnerTeamId, matchId]
  );
  await advanceWinner(matchId);
}

module.exports = { reportScore, confirmScore, disputeScore, overrideScore, advanceWinner };
