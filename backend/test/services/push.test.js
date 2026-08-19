jest.mock('expo-server-sdk', () => {
  const sendPushNotificationsAsync = jest.fn().mockResolvedValue([]);
  return {
    Expo: jest.fn().mockImplementation(() => ({ sendPushNotificationsAsync })),
    __sendPushNotificationsAsync: sendPushNotificationsAsync,
  };
});

const { pool, query } = require('../../src/db/pool');
const { sendPushToPlayers, notifyIfMatchReady } = require('../../src/services/push');
const { __sendPushNotificationsAsync } = require('expo-server-sdk');

afterAll(() => pool.end());

beforeEach(() => {
  __sendPushNotificationsAsync.mockClear();
});

async function makeEvent() {
  const { rows: adminRows } = await query(`INSERT INTO admins (email) VALUES ($1) RETURNING id`, [`e-${Date.now()}-${Math.random()}@example.com`]);
  const { rows: eventRows } = await query(
    `INSERT INTO events (admin_id, name, sport_label, format, join_code) VALUES ($1, 'T', 'Cornhole', 'round_robin', $2) RETURNING id`,
    [adminRows[0].id, `C-${Math.random()}`]
  );
  return eventRows[0].id;
}

async function makeTeamWithPlayer(eventId, name, pushToken) {
  const { rows: teamRows } = await query(`INSERT INTO teams (event_id, name) VALUES ($1, $2) RETURNING id`, [eventId, name]);
  await query(
    `INSERT INTO players (event_id, team_id, name, device_session_token, expo_push_token) VALUES ($1, $2, $3, $4, $5)`,
    [eventId, teamRows[0].id, `${name} Player`, `tok-${Math.random()}`, pushToken]
  );
  return teamRows[0].id;
}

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

test('notifyIfMatchReady does not send a push when only one team slot is filled', async () => {
  const eventId = await makeEvent();
  const teamAId = await makeTeamWithPlayer(eventId, 'A', 'ExponentPushToken[aaa]');
  const { rows: matchRows } = await query(
    `INSERT INTO matches (event_id, round_number, team_a_id, team_b_id) VALUES ($1, 1, $2, NULL) RETURNING id`,
    [eventId, teamAId]
  );

  await notifyIfMatchReady(matchRows[0].id);

  expect(__sendPushNotificationsAsync).not.toHaveBeenCalled();
});

test('notifyIfMatchReady sends a push to both teams players once both slots are filled', async () => {
  const eventId = await makeEvent();
  const teamAId = await makeTeamWithPlayer(eventId, 'A', 'ExponentPushToken[aaa]');
  const teamBId = await makeTeamWithPlayer(eventId, 'B', 'ExponentPushToken[bbb]');
  const { rows: matchRows } = await query(
    `INSERT INTO matches (event_id, round_number, team_a_id, team_b_id, station_label) VALUES ($1, 1, $2, $3, 'Court 2') RETURNING id`,
    [eventId, teamAId, teamBId]
  );

  await notifyIfMatchReady(matchRows[0].id);

  expect(__sendPushNotificationsAsync).toHaveBeenCalledTimes(1);
  const messages = __sendPushNotificationsAsync.mock.calls[0][0];
  expect(messages).toHaveLength(2);
  expect(messages.map((m) => m.to).sort()).toEqual(['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']);
  expect(messages[0].body).toBe('Head to Court 2');
  // The eventId in the data payload is what lets the mobile app's deep-link
  // handler (App.js) route a tapped notification straight to PlayerMatch.
  expect(messages[0].data).toEqual({ eventId });
});
