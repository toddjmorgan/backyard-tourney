const request = require('supertest');
const crypto = require('crypto');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { signAdminToken } = require('../../src/auth/middleware');
const { startEvent } = require('../../src/services/startEvent');
const { __sendPushNotificationsAsync } = require('expo-server-sdk');

afterAll(() => pool.end());

async function makeAdmin() {
  const { rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  return rows[0].id;
}

async function makeAdminWithPushToken(pushToken) {
  const { rows } = await query(
    `INSERT INTO admins (email, expo_push_token) VALUES ($1, $2) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`, pushToken]
  );
  return rows[0].id;
}

async function makeSingleElimEvent(adminId, teamCount) {
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code)
     VALUES ($1, 'Test', 'Cornhole', 'single_elim', $2) RETURNING id`,
    [adminId, `CODE-${Math.random()}`]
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

async function makePlayerOnTeam(eventId, teamId) {
  const deviceSessionToken = crypto.randomBytes(24).toString('hex');
  const { rows } = await query(
    `INSERT INTO players (event_id, team_id, name, device_session_token) VALUES ($1, $2, 'Player', $3) RETURNING id`,
    [eventId, teamId, deviceSessionToken]
  );
  return { playerId: rows[0].id, deviceSessionToken };
}

async function makeUnassignedPlayer(eventId) {
  const deviceSessionToken = crypto.randomBytes(24).toString('hex');
  const { rows } = await query(
    `INSERT INTO players (event_id, name, device_session_token) VALUES ($1, 'Player', $2) RETURNING id`,
    [eventId, deviceSessionToken]
  );
  return { playerId: rows[0].id, deviceSessionToken };
}

test('report then confirm via HTTP advances the winner into the next match', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);
  const playerB = await makePlayerOnTeam(match.event_id, match.team_b_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  await request(app)
    .post(`/api/v1/matches/${match.id}/confirm`)
    .set('Authorization', `Bearer ${playerB.deviceSessionToken}`)
    .send({})
    .expect(200);

  const { rows } = await query(
    `SELECT status, winner_team_id, next_match_id FROM matches WHERE id = $1`,
    [match.id]
  );
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_a_id);
});

test('the reporting team cannot confirm its own score via HTTP (409)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  await request(app)
    .post(`/api/v1/matches/${match.id}/confirm`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({})
    .expect(409);
});

test('dispute then admin override via HTTP force-confirms the match', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);
  const playerB = await makePlayerOnTeam(match.event_id, match.team_b_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  await request(app)
    .post(`/api/v1/matches/${match.id}/dispute`)
    .set('Authorization', `Bearer ${playerB.deviceSessionToken}`)
    .send({})
    .expect(200);

  let { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('disputed');

  await request(app)
    .post(`/api/v1/admin/matches/${match.id}/override`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ teamAScore: 15, teamBScore: 21, winnerTeamId: match.team_b_id })
    .expect(200);

  ({ rows } = await query(
    `SELECT status, winner_team_id, team_a_score FROM matches WHERE id = $1`,
    [match.id]
  ));
  expect(rows[0].status).toBe('confirmed');
  expect(rows[0].winner_team_id).toBe(match.team_b_id);
  expect(rows[0].team_a_score).toBe(15);
});

test('disputing a match sends a push notification to the event admin\'s registered token', async () => {
  const adminId = await makeAdminWithPushToken('ExponentPushToken[admin-dispute]');
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);
  const playerB = await makePlayerOnTeam(match.event_id, match.team_b_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  __sendPushNotificationsAsync.mockClear();

  await request(app)
    .post(`/api/v1/matches/${match.id}/dispute`)
    .set('Authorization', `Bearer ${playerB.deviceSessionToken}`)
    .send({})
    .expect(200);

  expect(__sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
  const messages = __sendPushNotificationsAsync.mock.calls[0][0];
  expect(messages).toHaveLength(1);
  expect(messages[0].to).toBe('ExponentPushToken[admin-dispute]');
  expect(messages[0].title).toBe('Score disputed');
});

test('disputing a match when the admin has no registered push token does not send a push or throw', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);
  const playerB = await makePlayerOnTeam(match.event_id, match.team_b_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  __sendPushNotificationsAsync.mockClear();

  await request(app)
    .post(`/api/v1/matches/${match.id}/dispute`)
    .set('Authorization', `Bearer ${playerB.deviceSessionToken}`)
    .send({})
    .expect(200);

  expect(__sendPushNotificationsAsync).not.toHaveBeenCalled();
});

test('a player from a different event cannot report a score on this event\'s match (404)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);

  const otherAdminId = await makeAdmin();
  const { eventId: otherEventId } = await makeSingleElimEvent(otherAdminId, 2);
  const outsider = await makeUnassignedPlayer(otherEventId);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${outsider.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(404);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('pending');
});

test('a player from a different event cannot confirm a score on this event\'s match (404)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  const otherAdminId = await makeAdmin();
  const { eventId: otherEventId } = await makeSingleElimEvent(otherAdminId, 2);
  const outsider = await makeUnassignedPlayer(otherEventId);

  await request(app)
    .post(`/api/v1/matches/${match.id}/confirm`)
    .set('Authorization', `Bearer ${outsider.deviceSessionToken}`)
    .send({})
    .expect(404);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');
});

test('a player from a different event cannot dispute this event\'s match (404)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);

  const otherAdminId = await makeAdmin();
  const { eventId: otherEventId } = await makeSingleElimEvent(otherAdminId, 2);
  const outsider = await makeUnassignedPlayer(otherEventId);

  await request(app)
    .post(`/api/v1/matches/${match.id}/dispute`)
    .set('Authorization', `Bearer ${outsider.deviceSessionToken}`)
    .send({})
    .expect(404);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('pending');
});

test('an admin who does not own the event cannot override this event\'s match (404)', async () => {
  const ownerId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(ownerId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  const otherAdminId = await makeAdmin();
  const otherAdminToken = signAdminToken(otherAdminId);

  await request(app)
    .post(`/api/v1/admin/matches/${match.id}/override`)
    .set('Authorization', `Bearer ${otherAdminToken}`)
    .send({ teamAScore: 15, teamBScore: 21, winnerTeamId: match.team_b_id })
    .expect(404);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');
});

test('IMPORTANT: a player on a third, unrelated team in the same event cannot report a score on a match that is not theirs (409)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const { rows: thirdTeamRows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, 'Third Team') RETURNING id`,
    [match.event_id]
  );
  const thirdTeamPlayer = await makePlayerOnTeam(match.event_id, thirdTeamRows[0].id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${thirdTeamPlayer.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(409);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('pending');
});

test('IMPORTANT: an unassigned player (no team) cannot report a score on any match in their event (409)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const unassigned = await makeUnassignedPlayer(match.event_id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${unassigned.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(409);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('pending');
});

test('IMPORTANT: a player on a third, unrelated team cannot confirm a score on a match that is not theirs (409)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const playerA = await makePlayerOnTeam(match.event_id, match.team_a_id);
  const { rows: thirdTeamRows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, 'Third Team') RETURNING id`,
    [match.event_id]
  );
  const thirdTeamPlayer = await makePlayerOnTeam(match.event_id, thirdTeamRows[0].id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/report`)
    .set('Authorization', `Bearer ${playerA.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(200);

  await request(app)
    .post(`/api/v1/matches/${match.id}/confirm`)
    .set('Authorization', `Bearer ${thirdTeamPlayer.deviceSessionToken}`)
    .send({})
    .expect(409);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('awaiting_confirmation');
});

test('IMPORTANT: a player on a third, unrelated team cannot dispute a match that is not theirs (409)', async () => {
  const adminId = await makeAdmin();
  const { matches } = await makeSingleElimEvent(adminId, 4);
  const match = matches.find((m) => m.round_number === 1);
  const { rows: thirdTeamRows } = await query(
    `INSERT INTO teams (event_id, name) VALUES ($1, 'Third Team') RETURNING id`,
    [match.event_id]
  );
  const thirdTeamPlayer = await makePlayerOnTeam(match.event_id, thirdTeamRows[0].id);

  await request(app)
    .post(`/api/v1/matches/${match.id}/dispute`)
    .set('Authorization', `Bearer ${thirdTeamPlayer.deviceSessionToken}`)
    .send({})
    .expect(409);

  const { rows } = await query(`SELECT status FROM matches WHERE id = $1`, [match.id]);
  expect(rows[0].status).toBe('pending');
});

test('acting on a nonexistent match returns 404, not a 500', async () => {
  const adminId = await makeAdmin();
  const { eventId } = await makeSingleElimEvent(adminId, 2);
  const player = await makeUnassignedPlayer(eventId);

  await request(app)
    .post(`/api/v1/matches/999999999/report`)
    .set('Authorization', `Bearer ${player.deviceSessionToken}`)
    .send({ teamAScore: 21, teamBScore: 10 })
    .expect(404);
});
