jest.mock('../../src/services/push', () => ({
  sendPushToPlayers: jest.fn().mockResolvedValue(undefined),
  sendPushToToken: jest.fn().mockResolvedValue(undefined),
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

test('notifies every round-1 non-bye match plus the final (via the bye advancing into it), and never the bye match itself', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  const round1NonBye = matches.find((m) => m.round_number === 1 && !m.bye);
  const round1Bye = matches.find((m) => m.round_number === 1 && m.bye);
  const final = matches.find((m) => m.round_number === 2);

  // Two calls: the round-1 notify loop fires for the real round-1 match, and
  // the bye's advanceWinner call (Pass 3) fires for the final it advances
  // into (notifyIfMatchReady itself decides whether both slots are filled —
  // here it isn't yet, since only the bye side has advanced — but the mock
  // just records that it was asked).
  expect(notifyIfMatchReady).toHaveBeenCalledTimes(2);
  expect(notifyIfMatchReady).toHaveBeenCalledWith(round1NonBye.id);
  expect(notifyIfMatchReady).toHaveBeenCalledWith(final.id);
  expect(notifyIfMatchReady).not.toHaveBeenCalledWith(round1Bye.id);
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

test('CRITICAL: a 3-team single-elim bracket advances the bye winner into the final so the final can fill both slots', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 3);
  await startEvent(eventId);

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  const bye = matches.find((m) => m.round_number === 1 && m.bye);
  const final = matches.find((m) => m.round_number === 2);

  // Before this fix, the bye's winner never reached next_match_id, so the
  // final's team_a_id/team_b_id would both still be null.
  expect([final.team_a_id, final.team_b_id]).toContain(bye.winner_team_id);
  expect(final.team_a_id === null && final.team_b_id === null).toBe(false);
});

test('CRITICAL: a 5-team single-elim bracket (bracket size 8, 3 byes) advances all three byes, including two byes feeding the same match', async () => {
  const { eventId } = await makeEventWithTeams('single_elim', 5);
  await startEvent(eventId);

  const { rows: matches } = await query(
    `SELECT * FROM matches WHERE event_id = $1 ORDER BY round_number, id`,
    [eventId]
  );
  const byes = matches.filter((m) => m.round_number === 1 && m.bye);
  expect(byes).toHaveLength(3);

  for (const bye of byes) {
    const nextMatch = matches.find((m) => m.id === bye.next_match_id);
    expect(nextMatch).toBeTruthy();
    expect([nextMatch.team_a_id, nextMatch.team_b_id]).toContain(bye.winner_team_id);
  }

  // Any round-2 match with both a and b filled must actually be the correct
  // pair of winners feeding into it (not e.g. one bye winner duplicated into
  // both slots).
  const round2 = matches.filter((m) => m.round_number === 2);
  for (const m of round2) {
    if (m.team_a_id !== null && m.team_b_id !== null) {
      const feeders = matches.filter((f) => f.next_match_id === m.id);
      expect(feeders).toHaveLength(2);
      const feederWinners = feeders.filter((f) => f.winner_team_id !== null).map((f) => f.winner_team_id);
      for (const w of feederWinners) {
        expect([m.team_a_id, m.team_b_id]).toContain(w);
      }
    }
  }
});

test('IMPORTANT: two concurrent start-taps on the same event race safely — exactly one wins, no duplicate match set', async () => {
  const { eventId } = await makeEventWithTeams('round_robin', 4);

  // Pre-warm the pool so both calls actually run concurrently rather than
  // serializing behind a cold connection setup (same technique used by the
  // magic-link concurrency test).
  await Promise.all(Array.from({ length: 8 }, () => query('select pg_sleep(0)')));

  const outcomes = await Promise.allSettled([startEvent(eventId), startEvent(eventId)]);
  const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
  const rejected = outcomes.filter((o) => o.status === 'rejected');

  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);

  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  expect(matches).toHaveLength(6); // one full round-robin set, not two

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('active');
});

test('IMPORTANT: withTransaction (startEvent\'s transaction helper) rolls back every statement when the callback throws partway through', async () => {
  // This directly exercises the rollback path startEvent.js relies on: an
  // UPDATE that would otherwise commit (flipping status to 'active') must
  // not survive when a later statement in the same callback throws.
  const { withTransaction } = require('../../src/db/pool');
  const { eventId } = await makeEventWithTeams('round_robin', 4);

  await expect(
    withTransaction(async (client) => {
      await client.query(`UPDATE events SET status = 'active' WHERE id = $1`, [eventId]);
      const { rows } = await client.query(
        `INSERT INTO teams (event_id, name) VALUES ($1, 'Injected') RETURNING id`,
        [eventId]
      );
      expect(rows).toHaveLength(1); // the insert itself succeeded within the transaction...
      throw new Error('Injected failure for test');
    })
  ).rejects.toThrow('Injected failure for test');

  // ...but neither the status flip nor the insert survives the rollback.
  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('draft');
  const { rows: teamRows } = await query(`SELECT * FROM teams WHERE event_id = $1 AND name = 'Injected'`, [eventId]);
  expect(teamRows).toHaveLength(0);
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
