const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore, disputeScore, overrideScore } = require('../../src/services/scoring');

afterAll(() => pool.end());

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
