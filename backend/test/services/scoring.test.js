jest.mock('../../src/services/push', () => ({
  sendPushToPlayers: jest.fn().mockResolvedValue(undefined),
  sendPushToToken: jest.fn().mockResolvedValue(undefined),
  playerIdsForTeam: jest.fn().mockResolvedValue([]),
  notifyIfMatchReady: jest.fn().mockResolvedValue(undefined),
}));

const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../../src/services/scoring');
const { sendPushToPlayers, sendPushToToken, playerIdsForTeam, notifyIfMatchReady } = require('../../src/services/push');

afterAll(() => pool.end());

beforeEach(() => {
  sendPushToPlayers.mockClear();
  sendPushToToken.mockClear();
  playerIdsForTeam.mockClear();
  notifyIfMatchReady.mockClear();
  // Restore default resolved behavior in case an earlier test overrode it
  // with a mockRejectedValueOnce/mockImplementationOnce.
  sendPushToPlayers.mockResolvedValue(undefined);
  sendPushToToken.mockResolvedValue(undefined);
  playerIdsForTeam.mockResolvedValue([]);
  notifyIfMatchReady.mockResolvedValue(undefined);
});

async function makeSingleElimEvent(teamCount) {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'single_elim', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  for (let i = 0; i < teamCount; i++) {
    await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2)`, [eventId, `Team ${i}`]);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  return { eventId, matches };
}

test('report then confirm advances the winner into next_match_id', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  let { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');

  await confirmScore(match.id, match.team_b_id);
  ({ rows } = await query(`SELECT status, winner_team_id, next_match_id FROM matches WHERE id = $1`, [match.id]));
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_a_id);

  const { rows: nextMatchRows } = await query(
    `SELECT team_a_id, team_b_id FROM matches WHERE id = $1`,
    [rows[0].next_match_id]
  );
  expect([nextMatchRows[0].team_a_id, nextMatchRows[0].team_b_id]).toContain(match.team_a_id);
});

test('dispute marks the match disputed, and admin override force-confirms it', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  await disputeScore(match.id, match.team_b_id);
  let { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('disputed');

  await overrideScore(match.id, 15, 21, match.team_b_id);
  ({ rows } = await query(`SELECT status, winner_team_id, team_a_score, team_b_score FROM matches WHERE id = $1`, [match.id]));
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_b_id);
  expect(rows[0].team_a_score).toBe(15);
});

test('IMPORTANT: reportScore/confirmScore/disputeScore reject a team id that is not actually in the match', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  const otherMatch = matches.find((m) => m.round_number === 1 && m.id !== match.id);
  // otherMatch.team_a_id is a real team, but not part of `match`.
  const thirdTeamId = otherMatch.team_a_id;

  await expect(reportScore(match.id, thirdTeamId, 21, 10)).rejects.toThrow();
  await expect(reportScore(match.id, null, 21, 10)).rejects.toThrow();

  await reportScore(match.id, match.team_a_id, 21, 10);
  await expect(confirmScore(match.id, thirdTeamId)).rejects.toThrow();
  await expect(disputeScore(match.id, thirdTeamId)).rejects.toThrow();

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');
});

test('IMPORTANT: reportScore/confirmScore/disputeScore reject a match with a null opponent slot (bye winner waiting on the other semifinal)', async () => {
  const { matches } = await makeSingleElimEvent(3);
  // With 3 teams, one team gets a bye straight into the final; the final
  // match is inserted with team_a_id set (the bye winner, advanced by
  // startEvent's Pass 3) and team_b_id still null, since the other
  // semifinal hasn't been played/confirmed yet.
  const finalMatch = matches.find((m) => m.round_number === 2);
  expect(finalMatch.team_a_id).not.toBeNull();
  expect(finalMatch.team_b_id).toBeNull();

  await expect(
    reportScore(finalMatch.id, finalMatch.team_a_id, 21, 10)
  ).rejects.toThrow();
  await expect(confirmScore(finalMatch.id, finalMatch.team_a_id)).rejects.toThrow();
  await expect(disputeScore(finalMatch.id, finalMatch.team_a_id)).rejects.toThrow();

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [finalMatch.id]);
  expect(rows[0].status).toBe('pending');
});

test('a team cannot confirm its own reported score', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  await reportScore(match.id, match.team_a_id, 21, 10);
  await expect(confirmScore(match.id, match.team_a_id)).rejects.toThrow();
});

test('advanceWinner on the final match does not error (no next_match_id)', async () => {
  const { matches } = await makeSingleElimEvent(2);
  const match = matches[0];
  expect(match.next_match_id).toBeNull();

  await reportScore(match.id, match.team_a_id, 21, 10);
  await confirmScore(match.id, match.team_b_id);

  const { rows } = await query(`SELECT status, winner_team_id, next_match_id FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_a_id);
  expect(rows[0].next_match_id).toBeNull();
});

test('reportScore notifies the other team, not the reporting team', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);

  expect(playerIdsForTeam).toHaveBeenCalledWith(match.team_b_id);
  expect(playerIdsForTeam).not.toHaveBeenCalledWith(match.team_a_id);
  expect(sendPushToPlayers).toHaveBeenCalledWith(
    expect.anything(),
    'Score submitted',
    'Confirm the reported score',
    { eventId: match.event_id }
  );
});

test('reportScore notifies the reporting team B\'s opponent (team A) too', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_b_id, 10, 21);

  expect(playerIdsForTeam).toHaveBeenCalledWith(match.team_a_id);
  expect(playerIdsForTeam).not.toHaveBeenCalledWith(match.team_b_id);
});

test('confirmScore advances the winner and notifies the next match once both slots are filled', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  notifyIfMatchReady.mockClear();
  await confirmScore(match.id, match.team_b_id);

  const { rows } = await query(`SELECT next_match_id FROM matches WHERE id = $1`, [match.id]);
  expect(notifyIfMatchReady).toHaveBeenCalledTimes(1);
  expect(notifyIfMatchReady).toHaveBeenCalledWith(rows[0].next_match_id);
});

test('overrideScore also notifies the next match via advanceWinner', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  await disputeScore(match.id, match.team_b_id);
  notifyIfMatchReady.mockClear();
  await overrideScore(match.id, 15, 21, match.team_b_id);

  const { rows } = await query(`SELECT next_match_id FROM matches WHERE id = $1`, [match.id]);
  expect(notifyIfMatchReady).toHaveBeenCalledWith(rows[0].next_match_id);
});

test('advanceWinner on the final match (no next_match_id) does not call notifyIfMatchReady', async () => {
  const { matches } = await makeSingleElimEvent(2);
  const match = matches[0];
  expect(match.next_match_id).toBeNull();

  await reportScore(match.id, match.team_a_id, 21, 10);
  notifyIfMatchReady.mockClear();
  await confirmScore(match.id, match.team_b_id);

  expect(notifyIfMatchReady).not.toHaveBeenCalled();
});

test('a rejected notifyIfMatchReady does not make confirmScore/overrideScore reject', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  await reportScore(match.id, match.team_a_id, 21, 10);

  notifyIfMatchReady.mockRejectedValueOnce(new Error('Expo API outage'));
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await expect(confirmScore(match.id, match.team_b_id)).resolves.toBeUndefined();

  const { rows } = await query(`SELECT status, winner_team_id FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_a_id);
  expect(consoleError).toHaveBeenCalled();
  consoleError.mockRestore();
});

test('disputeScore notifies the event admin via sendPushToToken when a push token is registered', async () => {
  const { eventId, matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  const { rows: eventRows } = await query(`SELECT admin_id FROM events WHERE id = $1`, [eventId]);
  await query(`UPDATE admins SET expo_push_token = $1 WHERE id = $2`, ['ExponentPushToken[admin-1]', eventRows[0].admin_id]);

  await reportScore(match.id, match.team_a_id, 21, 10);
  sendPushToToken.mockClear();
  await disputeScore(match.id, match.team_b_id);

  expect(sendPushToToken).toHaveBeenCalledWith(
    'ExponentPushToken[admin-1]',
    'Score disputed',
    expect.any(String),
    { matchId: match.id }
  );
});

test('disputeScore does not call sendPushToToken when the admin has no push token registered', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  await reportScore(match.id, match.team_a_id, 21, 10);
  sendPushToToken.mockClear();
  await disputeScore(match.id, match.team_b_id);

  expect(sendPushToToken).not.toHaveBeenCalled();
});

test('a rejected sendPushToToken does not make disputeScore reject', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);
  await query(
    `UPDATE admins SET expo_push_token = 'ExponentPushToken[admin-err]'
     WHERE id = (SELECT admin_id FROM events WHERE id = $1)`,
    [match.event_id]
  );

  await reportScore(match.id, match.team_a_id, 21, 10);
  sendPushToToken.mockRejectedValueOnce(new Error('Expo API outage'));
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await expect(disputeScore(match.id, match.team_b_id)).resolves.toBeUndefined();

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('disputed');
  expect(consoleError).toHaveBeenCalled();
  consoleError.mockRestore();
});

test('a rejected sendPushToPlayers does not make reportScore reject', async () => {
  const { matches } = await makeSingleElimEvent(4);
  const match = matches.find((m) => m.round_number === 1);

  sendPushToPlayers.mockRejectedValueOnce(new Error('Expo API outage'));
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await expect(reportScore(match.id, match.team_a_id, 21, 10)).resolves.toBeUndefined();

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');
  expect(consoleError).toHaveBeenCalled();
  consoleError.mockRestore();
});
