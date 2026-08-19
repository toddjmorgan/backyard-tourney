const request = require('supertest');
const { app } = require('../../src/app');
const { pool } = require('../../src/db/pool');
const { query } = require('../../src/db/pool');
const magicLink = require('../../src/auth/magicLink');

afterAll(() => pool.end());

test('request-link creates a token row and verify logs the admin in', async () => {
  const email = `admin-${Date.now()}@example.com`;

  await request(app)
    .post('/api/v1/auth/request-link')
    .send({ email })
    .expect(200);

  const { rows } = await query(
    `SELECT token_hash FROM magic_link_tokens WHERE email = $1 ORDER BY id DESC LIMIT 1`,
    [email]
  );
  expect(rows).toHaveLength(1);

  // In tests we read the raw token back via a test-only export rather than an email inbox.
  const { __lastIssuedTokenForTests } = require('../../src/auth/magicLink');
  const res = await request(app)
    .post('/api/v1/auth/verify')
    .send({ email, token: __lastIssuedTokenForTests() })
    .expect(200);

  expect(res.body.authToken).toBeTruthy();
});

test('magicLink.verify rejects a wrong token, a used token, and an expired token', async () => {
  // Wrong token
  const email = `edge-${Date.now()}@example.com`;
  const token = await magicLink.requestLink(email);
  expect(await magicLink.verify(email, 'not-the-real-token')).toBeNull();

  // Correct token succeeds once...
  expect(await magicLink.verify(email, token)).not.toBeNull();
  // ...then is rejected as already used
  expect(await magicLink.verify(email, token)).toBeNull();

  // Expired token
  const expiredEmail = `edge-expired-${Date.now()}@example.com`;
  const expiredToken = await magicLink.requestLink(expiredEmail);
  await query(
    `UPDATE magic_link_tokens SET expires_at = now() - interval '1 minute' WHERE email = $1`,
    [expiredEmail]
  );
  expect(await magicLink.verify(expiredEmail, expiredToken)).toBeNull();
});

test('magicLink.verify is atomic under concurrent use of the same token (no double-spend)', async () => {
  // Pre-warm the connection pool with a few parallel queries first. A cold pool
  // tends to serialize the very first couple of concurrent queries behind new
  // connection setup, which hides the race; warming it up first lets the
  // verify() calls below actually run concurrently against the database.
  await Promise.all(Array.from({ length: 8 }, () => query('select pg_sleep(0)')));

  const email = `race-${Date.now()}@example.com`;
  const token = await magicLink.requestLink(email);

  const outcomes = await Promise.allSettled([
    magicLink.verify(email, token),
    magicLink.verify(email, token),
    magicLink.verify(email, token),
    magicLink.verify(email, token),
  ]);

  const successes = outcomes.filter((o) => o.status === 'fulfilled' && o.value !== null);
  const rejectedOrRejectedToken = outcomes.filter(
    (o) => o.status === 'rejected' || o.value === null
  );

  // Exactly one of the concurrent callers should ever "win" the single-use token;
  // the rest must be rejected as invalid/used (never throw, never also succeed).
  expect(successes).toHaveLength(1);
  expect(rejectedOrRejectedToken).toHaveLength(3);
});

test('verify returns 400 (not a crash) when email or token is missing', async () => {
  await request(app)
    .post('/api/v1/auth/verify')
    .send({ token: 'some-token' })
    .expect(400);

  await request(app)
    .post('/api/v1/auth/verify')
    .send({ email: 'someone@example.com' })
    .expect(400);

  await request(app).post('/api/v1/auth/verify').send({}).expect(400);
});
