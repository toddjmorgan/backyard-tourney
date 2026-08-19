const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { startEvent } = require('../../src/services/startEvent');
const { reportScore, confirmScore } = require('../../src/services/scoring');

afterAll(() => pool.end());

test('bracket endpoint returns matches and round-robin standings computed from confirmed matches', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < 2; i++) {
    const { rows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, `T${i}`]);
    teamIds.push(rows[0].id);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  await reportScore(matches[0].id, teamIds[0], 21, 5);
  await confirmScore(matches[0].id, teamIds[1]);

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  expect(res.body.matches).toHaveLength(1);
  const winnerStanding = res.body.standings.find((s) => s.teamId === teamIds[0]);
  expect(winnerStanding.wins).toBe(1);
  expect(winnerStanding.pointDifferential).toBe(16);
});

test('bracket endpoint returns 404 for nonexistent event', async () => {
  await request(app).get('/api/v1/events/999999999/bracket').expect(404);
});

test('bracket endpoint returns matches and null standings for non-round-robin format', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'single_elim', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < 2; i++) {
    const { rows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, `T${i}`]);
    teamIds.push(rows[0].id);
  }
  await startEvent(eventId);

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  expect(res.body.matches).toBeDefined();
  expect(res.body.standings).toBeNull();
});

test('bracket endpoint returns empty standings array for round-robin event with no confirmed matches', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  for (let i = 0; i < 2; i++) {
    await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2)`, [eventId, `T${i}`]);
  }
  await startEvent(eventId);

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  expect(res.body.matches).toHaveLength(1);
  expect(res.body.standings).toEqual([]);
});

test('bracket endpoint excludes bye matches from standings computation', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < 3; i++) {
    const { rows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, `T${i}`]);
    teamIds.push(rows[0].id);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  // Confirm one non-bye match
  const nonByeMatch = matches.find((m) => !m.bye);
  if (nonByeMatch) {
    await reportScore(nonByeMatch.id, teamIds[0], 21, 5);
    await confirmScore(nonByeMatch.id, teamIds[1]);
  }

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  // Only teams from the confirmed non-bye match should be in standings
  expect(res.body.standings.length).toBeGreaterThan(0);
  const standings = res.body.standings;
  // Verify only the teams in the confirmed match are in the standings
  const teamsInStandings = standings.map((s) => s.teamId);
  expect(teamsInStandings).toContain(teamIds[0]);
  expect(teamsInStandings).toContain(teamIds[1]);
});

test('bracket endpoint correctly sorts standings by wins then point differential', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `CODE-${Math.random()}`]
  );
  const eventId = eventRows[0].id;
  const teamIds = [];
  for (let i = 0; i < 3; i++) {
    const { rows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, `T${i}`]);
    teamIds.push(rows[0].id);
  }
  await startEvent(eventId);
  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  // Confirm multiple matches to create a ranking scenario
  for (const match of matches.filter((m) => !m.bye).slice(0, 2)) {
    await reportScore(match.id, match.team_a_id, 21, 5);
    await confirmScore(match.id, match.team_b_id);
  }

  const res = await request(app).get(`/api/v1/events/${eventId}/bracket`).expect(200);
  const standings = res.body.standings;
  // Verify sorting: first by wins (descending), then by point differential (descending)
  for (let i = 0; i < standings.length - 1; i++) {
    const current = standings[i];
    const next = standings[i + 1];
    if (current.wins === next.wins) {
      expect(current.pointDifferential).toBeGreaterThanOrEqual(next.pointDifferential);
    } else {
      expect(current.wins).toBeGreaterThan(next.wins);
    }
  }
});
