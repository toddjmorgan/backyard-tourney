const { Expo } = require('expo-server-sdk');
const { query } = require('../db/pool');

const expo = new Expo();

async function sendPushToPlayers(playerIds, title, body, data = {}) {
  if (playerIds.length === 0) return;
  const { rows } = await query(
    `SELECT expo_push_token FROM players WHERE id = ANY($1) AND expo_push_token IS NOT NULL`,
    [playerIds]
  );
  const messages = rows
    // Guard for environments (e.g. jest.mock('expo-server-sdk')) where the mocked
    // Expo class doesn't carry the real static isExpoPushToken validator.
    .filter((r) => typeof Expo.isExpoPushToken !== 'function' || Expo.isExpoPushToken(r.expo_push_token))
    .map((r) => ({ to: r.expo_push_token, sound: 'default', title, body, data }));
  if (messages.length === 0) return;
  await expo.sendPushNotificationsAsync(messages);
}

async function playerIdsForTeam(teamId) {
  const { rows } = await query(`SELECT id FROM players WHERE team_id = $1`, [teamId]);
  return rows.map((r) => r.id);
}

// Like sendPushToPlayers, but for a single already-known Expo push token
// (e.g. an admin's, looked up via events.admin_id/admins.expo_push_token
// rather than the players table) instead of a list of player ids.
async function sendPushToToken(expoPushToken, title, body, data = {}) {
  if (!expoPushToken) return;
  if (typeof Expo.isExpoPushToken === 'function' && !Expo.isExpoPushToken(expoPushToken)) return;
  await expo.sendPushNotificationsAsync([{ to: expoPushToken, sound: 'default', title, body, data }]);
}

// Lives here (rather than in scoring.js) so both scoring.js and startEvent.js
// can import it without creating a circular dependency between them.
async function notifyIfMatchReady(matchId) {
  const { rows } = await query(
    `SELECT event_id, team_a_id, team_b_id, station_label FROM matches WHERE id = $1`,
    [matchId]
  );
  const { event_id: eventId, team_a_id: teamAId, team_b_id: teamBId, station_label: station } = rows[0];
  if (!teamAId || !teamBId) return;
  const playerIds = [...(await playerIdsForTeam(teamAId)), ...(await playerIdsForTeam(teamBId))];
  await sendPushToPlayers(
    playerIds,
    "You're up!",
    station ? `Head to ${station}` : 'Your match is ready',
    { eventId }
  );
}

module.exports = { sendPushToPlayers, sendPushToToken, playerIdsForTeam, notifyIfMatchReady };
