const { query, pool } = require('../src/db/pool');

afterAll(() => pool.end());

test('schema has an events table with a format check constraint', async () => {
  const result = await query(
    `INSERT INTO admins (email) VALUES ('test@example.com') RETURNING id`
  );
  const adminId = result.rows[0].id;
  await expect(
    query(
      `INSERT INTO events (admin_id, name, sport_label, format, join_code)
       VALUES ($1, 'Test Event', 'Cornhole', 'not_a_format', 'ABCD')`,
      [adminId]
    )
  ).rejects.toThrow();
});
