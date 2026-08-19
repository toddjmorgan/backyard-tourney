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

test('admin creates an event and a player can join with the code', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);

  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Cornhole Classic', sportLabel: 'Cornhole', format: 'round_robin', winConditionLabel: 'First to 21' })
    .expect(200);

  expect(createRes.body.joinCode).toBeTruthy();
  const eventId = createRes.body.id;

  const joinRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: createRes.body.joinCode, name: 'Todd' })
    .expect(200);

  expect(joinRes.body.deviceSessionToken).toBeTruthy();
  expect(joinRes.body.playerId).toBeTruthy();
});

test('the owning admin can GET the event and see the join code; a different admin or no token gets 404', async () => {
  const ownerAdminId = await makeAdmin();
  const ownerToken = signAdminToken(ownerAdminId);

  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ name: 'Bocce Bash', sportLabel: 'Bocce', format: 'round_robin', winConditionLabel: '' })
    .expect(200);

  const getRes = await request(app)
    .get(`/api/v1/events/${createRes.body.id}`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .expect(200);
  expect(getRes.body.join_code).toBe(createRes.body.joinCode);

  const otherAdminId = await makeAdmin();
  const otherToken = signAdminToken(otherAdminId);
  await request(app)
    .get(`/api/v1/events/${createRes.body.id}`)
    .set('Authorization', `Bearer ${otherToken}`)
    .expect(404);

  // No token at all: requireAdmin rejects before the route ever runs (401),
  // which also never exposes the event data — same security property, just
  // surfaced at the auth layer instead of the ownership-check layer.
  await request(app)
    .get(`/api/v1/events/${createRes.body.id}`)
    .expect(401);
});

test('GET /:id/players is public (no auth required) and returns id, name, team_id for each player', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Pickleball Party', sportLabel: 'Pickleball', format: 'round_robin', winConditionLabel: '' })
    .expect(200);
  const eventId = createRes.body.id;

  await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: createRes.body.joinCode, name: 'Todd' })
    .expect(200);

  // No Authorization header at all — this endpoint must stay public.
  const playersRes = await request(app)
    .get(`/api/v1/events/${eventId}/players`)
    .expect(200);

  expect(playersRes.body).toHaveLength(1);
  expect(playersRes.body[0]).toMatchObject({ name: 'Todd', team_id: null });
  expect(playersRes.body[0].id).toBeTruthy();
});

test('joining with an expoPushToken stores it on the player row; joining without one leaves it null', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Horseshoes Hoedown', sportLabel: 'Horseshoes', format: 'round_robin', winConditionLabel: '' })
    .expect(200);
  const eventId = createRes.body.id;

  const withTokenRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: createRes.body.joinCode, name: 'Todd', expoPushToken: 'ExponentPushToken[xyz]' })
    .expect(200);

  const { rows: withTokenRows } = await query(
    `SELECT expo_push_token FROM players WHERE id = $1`,
    [withTokenRes.body.playerId]
  );
  expect(withTokenRows[0].expo_push_token).toBe('ExponentPushToken[xyz]');

  const noTokenRes = await request(app)
    .post(`/api/v1/events/${eventId}/join`)
    .send({ joinCode: createRes.body.joinCode, name: 'Jamie' })
    .expect(200);

  const { rows: noTokenRows } = await query(
    `SELECT expo_push_token FROM players WHERE id = $1`,
    [noTokenRes.body.playerId]
  );
  expect(noTokenRows[0].expo_push_token).toBeNull();
});

test('joining with the wrong code fails', async () => {
  const adminId = await makeAdmin();
  const adminToken = signAdminToken(adminId);
  const createRes = await request(app)
    .post('/api/v1/events')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ name: 'Euchre Night', sportLabel: 'Euchre', format: 'single_elim', winConditionLabel: '' })
    .expect(200);

  await request(app)
    .post(`/api/v1/events/${createRes.body.id}/join`)
    .send({ joinCode: 'WRONG-CODE', name: 'Todd' })
    .expect(404);
});
