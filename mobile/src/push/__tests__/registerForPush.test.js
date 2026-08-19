jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn().mockResolvedValue({ data: 'ExponentPushToken[xyz]' }),
}));

const { registerForPush } = require('../registerForPush');
const Notifications = require('expo-notifications');

test('returns the Expo push token when permission is already granted', async () => {
  const token = await registerForPush();
  expect(token).toBe('ExponentPushToken[xyz]');
});

test('requests permission when not already granted, and returns the token once granted', async () => {
  Notifications.getPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined' });
  Notifications.requestPermissionsAsync.mockResolvedValueOnce({ status: 'granted' });

  const token = await registerForPush();

  expect(Notifications.requestPermissionsAsync).toHaveBeenCalled();
  expect(token).toBe('ExponentPushToken[xyz]');
});

test('returns null when permission is denied even after requesting', async () => {
  Notifications.getPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
  Notifications.requestPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });

  const token = await registerForPush();

  expect(token).toBeNull();
});
