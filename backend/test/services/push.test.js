jest.mock('expo-server-sdk', () => {
  const sendPushNotificationsAsync = jest.fn().mockResolvedValue([]);
  return {
    Expo: jest.fn().mockImplementation(() => ({ sendPushNotificationsAsync })),
    __sendPushNotificationsAsync: sendPushNotificationsAsync,
  };
});

const { pool, query } = require('../../src/db/pool');
const { sendPushToPlayers } = require('../../src/services/push');
const { __sendPushNotificationsAsync } = require('expo-server-sdk');

afterAll(() => pool.end());

test('sends a push message for every player with a registered token, skips players without one', async () => {
  const { rows: adminRows } = await query(`INSERT INTO admins (email) VALUES ($1) RETURNING id`, [`a-${Date.now()}@example.com`]);
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code) VALUES ($1, 'T', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `C-${Math.random()}`]
  );
  const { rows: p1 } = await query(
    `INSERT INTO players (event_id, name, device_session_token, expo_push_token) VALUES ($1, 'A', $2, 'ExponentPushToken[aaa]') RETURNING id`,
    [eventRows[0].id, `tok-${Math.random()}`]
  );
  const { rows: p2 } = await query(
    `INSERT INTO players (event_id, name, device_session_token) VALUES ($1, 'B', $2) RETURNING id`,
    [eventRows[0].id, `tok-${Math.random()}`]
  );

  await sendPushToPlayers([p1[0].id, p2[0].id], "You're up!", 'Court 2 vs. The Bean Bandits');

  expect(__sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
  const messages = __sendPushNotificationsAsync.mock.calls[0][0];
  expect(messages).toHaveLength(1);
  expect(messages[0].to).toBe('ExponentPushToken[aaa]');
});
