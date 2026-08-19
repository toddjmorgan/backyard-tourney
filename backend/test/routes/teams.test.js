const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { signAdminToken } = require('../../src/auth/middleware');

afterAll(() => pool.end());

test('admin creates teams and assigns joined players to them', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const adminToken = signAdminToken(adminRows[0].id);

  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const eventId = eventRes.body.id;

  const joinRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: eventRes.body.joinCode, name: 'Todd' });

  const teamRes = await request(app)
    .post(`/api/v1/events/${eventId}/teams`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'The Bean Bandits' })
    .expect(200);

  await request(app)
    .post(`/api/v1/events/${eventId}/teams/${teamRes.body.id}/assign`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ playerId: joinRes.body.playerId })
    .expect(200);

  const { rows } = await query(`SELECT team_id FROM players WHERE id = $1`, [joinRes.body.playerId]);
  expect(rows[0].team_id).toBe(teamRes.body.id);
});

test('GET /:id/teams is public (no auth required) and lists created teams', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const adminToken = signAdminToken(adminRows[0].id);

  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const eventId = eventRes.body.id;

  const teamRes = await request(app)
    .post(`/api/v1/events/${eventId}/teams`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'The Bean Bandits' })
    .expect(200);

  // No Authorization header at all — this endpoint must stay public.
  const listRes = await request(app)
    .get(`/api/v1/events/${eventId}/teams`)
    .expect(200);

  expect(listRes.body).toEqual([{ id: teamRes.body.id, name: 'The Bean Bandits' }]);
});

test('admin who does not own event cannot create team (404)', async () => {
  const { rows: admin1Rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin1-${Date.now()}@example.com`]
  );
  const admin1Token = signAdminToken(admin1Rows[0].id);

  const { rows: admin2Rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin2-${Date.now()}@example.com`]
  );
  const admin2Token = signAdminToken(admin2Rows[0].id);

  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${admin1Token}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const eventId = eventRes.body.id;

  await request(app)
    .post(`/api/v1/events/${eventId}/teams`)
    .set('Authorization', `Bearer ${admin2Token}`)
    .send({ name: 'Evil Team' })
    .expect(404);
});

test('admin who does not own event cannot assign player (404)', async () => {
  const { rows: admin1Rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin1-${Date.now()}@example.com`]
  );
  const admin1Token = signAdminToken(admin1Rows[0].id);

  const { rows: admin2Rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin2-${Date.now()}@example.com`]
  );
  const admin2Token = signAdminToken(admin2Rows[0].id);

  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${admin1Token}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const eventId = eventRes.body.id;

  const joinRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: eventRes.body.joinCode, name: 'Todd' });

  const teamRes = await request(app)
    .post(`/api/v1/events/${eventId}/teams`)
    .set('Authorization', `Bearer ${admin1Token}`)
    .send({ name: 'The Bean Bandits' });

  await request(app)
    .post(`/api/v1/events/${eventId}/teams/${teamRes.body.id}/assign`)
    .set('Authorization', `Bearer ${admin2Token}`)
    .send({ playerId: joinRes.body.playerId })
    .expect(404);
});

test('cannot assign player using teamId from different event (404)', async () => {
  const { rows: adminRows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}@example.com`]
  );
  const adminToken = signAdminToken(adminRows[0].id);

  // Create first event
  const event1Res = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test 1', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const event1Id = event1Res.body.id;

  // Create team in first event
  const team1Res = await request(app)
    .post(`/api/v1/events/${event1Id}/teams`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Team A' });

  // Create second event
  const event2Res = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test 2', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: '' });
  const event2Id = event2Res.body.id;

  // Join player to second event
  const joinRes = await request(app)
    .post(`/api/v1/events/${event2Id}/join`)
    .send({ joinCode: event2Res.body.joinCode, name: 'Alice' });

  // Try to assign player in event2 to team from event1 (should fail)
  await request(app)
    .post(`/api/v1/events/${event2Id}/teams/${team1Res.body.id}/assign`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ playerId: joinRes.body.playerId })
    .expect(404);
});
