jest.mock('../../src/services/push', () => ({
  sendPushToPlayers: jest.fn().mockResolvedValue(undefined),
  playerIdsForTeam: jest.fn().mockResolvedValue([]),
  notifyIfMatchReady: jest.fn().mockResolvedValue(undefined),
}));

const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { notifyIfMatchReady } = require('../../src/services/push');

afterAll(() => pool.end());

beforeEach(() => {
  notifyIfMatchReady.mockClear();
  notifyIfMatchReady.mockResolvedValue(undefined);
});

async function makeEventWithTeams(format, teamCount) {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', $2, $3) RETURNING id`,
    [adminRows[0].id, format, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < teamCount; i++) {
    const { rows } = await query(
      `INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`,
      [eventId, `Team ${i}`]
    );
    teamIds.push(rows[0].id);
  }
  return { eventId, teamIds };
}

test('starting a single-elim event with 3 teams inserts matches with correct next_match_id links', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  expect(matches).toHaveLength(3); // 2 round-1 matches (one a bye) + 1 final
  const round1 = matches.filter((m) => m.round_number === 1);
  const final = matches.filter((m) => m.round_number === 2);
  expect(final).toHaveLength(1);
  for (const m of round1) {
    expect(m.next_match_id).toBe(final[0].id);
  }

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('active');
});

test('starting a round-robin event inserts every team pair once', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  expect(matches).toHaveLength(6);
});

test('single-elim bye matches are auto-confirmed with a winner already set', async () => {
  const { eventId, teamIds } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 AND round_number = 1 ORDER BY id`,
    [eventId]
  );
  const byeMatches = matches.filter((m) => m.bye);
  expect(byeMatches).toHaveLength(1);
  const bye = byeMatches[0];
  expect(bye.status).toBe('confirmed');
  expect(bye.winner_team_id).toBe(bye.team_a_id);
  expect(teamIds).toContain(bye.winner_team_id);
  expect(bye.next_match_id).not.toBeNull();

  const nonByeMatches = matches.filter((m) => !m.bye);
  expect(nonByeMatches).toHaveLength(1);
  expect(nonByeMatches[0].status).toBe('pending');
  expect(nonByeMatches[0].winner_team_id).toBeNull();
});

test('starting an event with only one team fails without leaving partial state', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 1);
  await expect(startEvent(eventId)).rejects.toThrow();

  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  expect(matches).toHaveLength(0);

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('draft');
});

test('starting a non-existent event throws', async () => {
  await expect(startEvent(999999999)).rejects.toThrow();
});

test('starting an already-started event fails cleanly and does not insert a duplicate match set', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);
  await startEvent(eventId);

  const { rows: matchesAfterFirstStart } = await query(
    `SELECT * FROM matches WHERE event_id = $1`,
    [eventId]
  );
  expect(matchesAfterFirstStart).toHaveLength(6);

  await expect(startEvent(eventId)).rejects.toThrow();

  const { rows: matchesAfterSecondStart } = await query(
    `SELECT * FROM matches WHERE event_id = $1`,
    [eventId]
  );
  expect(matchesAfterSecondStart).toHaveLength(6);
  expect(matchesAfterSecondStart.map((m) => m.id).sort()).toEqual(
    matchesAfterFirstStart.map((m) => m.id).sort()
  );
});

test('notifies every round-1 non-bye match, and skips the bye and later-round matches', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  const round1NonBye = matches.find((m) => m.round_number === 1 && !m.bye);
  const round1Bye = matches.find((m) => m.round_number === 1 && m.bye);
  const final = matches.find((m) => m.round_number === 2);

  expect(notifyIfMatchReady).toHaveBeenCalledTimes(1);
  expect(notifyIfMatchReady).toHaveBeenCalledWith(round1NonBye.id);
  expect(notifyIfMatchReady).not.toHaveBeenCalledWith(round1Bye.id);
  expect(notifyIfMatchReady).not.toHaveBeenCalledWith(final.id);
});

test('notifies every round-1 match in a round-robin event with no byes', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);
  await startEvent(eventId);

  const { rows: matches } = await query(`SELECT id FROM matches WHERE event_id = $1`, [eventId]);
  expect(notifyIfMatchReady).toHaveBeenCalledTimes(matches.length);
  for (const m of matches) {
    expect(notifyIfMatchReady).toHaveBeenCalledWith(m.id);
  }
});

test('a rejected notifyIfMatchReady does not make startEvent reject', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);
  notifyIfMatchReady.mockRejectedValueOnce(new Error('Expo API outage'));
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await expect(startEvent(eventId)).resolves.toBeUndefined();

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('active');
  expect(consoleError).toHaveBeenCalled();
  consoleError.mockRestore();
});
