jest.mock('../../src/services/push', () => ({
  sendPushToPlayers: jest.fn().mockResolvedValue(undefined),
  playerIdsForTeam: jest.fn().mockResolvedValue([]),
  notifyIfMatchReady: jest.fn().mockResolvedValue(undefined),
}));

const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../../src/services/scoring');
const { sendPushToPlayers, playerIdsForTeam, notifyIfMatchReady } = require('../../src/services/push');

afterAll(() => pool.end());

beforeEach(() => {
  sendPushToPlayers.mockClear();
  playerIdsForTeam.mockClear();
  notifyIfMatchReady.mockClear();
  // Restore default resolved behavior in case an earlier test overrode it
  // with a mockRejectedValueOnce/mockImplementationOnce.
  sendPushToPlayers.mockResolvedValue(undefined);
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
  await disputeScore(match.id);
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
