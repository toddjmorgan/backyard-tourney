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
