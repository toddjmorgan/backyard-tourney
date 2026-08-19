const request = require('supertest');
const { app } = require('../../src/app');
const { pool, query } = require('../../src/db/pool');
const { signAdminToken } = require('../../src/auth/middleware');

afterAll(() => pool.end());

async function makeAdmin() {
  const { rows } = await query(
    `INSERT INTO admins (email) VALUES ($1) RETURNING id`,
    [`admin-${Date.now()}-${Math.random()}@example.com`]
  );
  return rows[0].id;
}

async function makeEventWithTeams(adminToken, format, teamCount) {
  const eventRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Test', sportLabel: 'Cornhole', format, winConditionLabel: '' });
  const eventId = eventRes.body.id;
  for (let i = 0; i < teamCount; i++) {
    await request(app)
      .post(`/api/v1/events/${eventId}/teams`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `Team ${i}` });
  }
  return eventId;
}

test('the owning admin can start an event via HTTP; it becomes active with matches inserted', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const eventId = await makeEventWithTeams(adminToken, 'round_robin', 3);

  await request(app)
    .post(`/api/v1/events/${eventId}/start`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('active');

  const { rows: matches } = await query(`SELECT * FROM matches WHERE event_id = $1`, [eventId]);
  expect(matches).toHaveLength(3);
});

test('admin who does not own the event cannot start it (404)', async () => {
  const ownerId = await makeAdmin();
  const ownerToken = signAdminToken(ownerId);
  const eventId = await makeEventWithTeams(ownerToken, 'round_robin', 3);

  const otherId = await makeAdmin();
  const otherToken = signAdminToken(otherId);

  await request(app)
    .post(`/api/v1/events/${eventId}/start`)
    .set('Authorization', `Bearer ${otherToken}`)
    .expect(404);

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('draft');
});

test('starting an event that does not exist returns 404', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);

  await request(app)
    .post(`/api/v1/events/999999999/start`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(404);
});

test('starting without a token returns 401', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const eventId = await makeEventWithTeams(adminToken, 'round_robin', 3);

  await request(app).post(`/api/v1/events/${eventId}/start`).expect(401);
});

test('starting an event with only one team fails sensibly (400), not a crash', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const eventId = await makeEventWithTeams(adminToken, 'single_elim', 1);

  await request(app)
    .post(`/api/v1/events/${eventId}/start`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(400);

  const { rows: eventRows } = await query(`SELECT status FROM events WHERE id = $1`, [eventId]);
  expect(eventRows[0].status).toBe('draft');
});

test('starting an event twice returns 400 on the second call, not 200 or a 500', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const eventId = await makeEventWithTeams(adminToken, 'round_robin', 4);

  await request(app)
    .post(`/api/v1/events/${eventId}/start`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(200);

  const { rows: matchesAfterFirstStart } = await query(
    `SELECT id FROM matches WHERE event_id = $1`,
    [eventId]
  );
  expect(matchesAfterFirstStart).toHaveLength(6);

  await request(app)
    .post(`/api/v1/events/${eventId}/start`)
    .set('Authorization', `Bearer ${adminToken}`)
    .expect(400);

  const { rows: matchesAfterSecondStart } = await query(
    `SELECT id FROM matches WHERE event_id = $1`,
    [eventId]
  );
  expect(matchesAfterSecondStart).toHaveLength(6);
});
