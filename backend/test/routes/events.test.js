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
