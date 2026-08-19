const Notifications = require('expo-notifications');

async function registerForPush() {
  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let status = existingStatus;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return null;
  const { data } = await Notifications.getExpoPushTokenAsync();
  return data;
}

module.exports = { registerForPush };
