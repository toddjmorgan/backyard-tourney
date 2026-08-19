import { render, screen, waitFor } from '@testing-library/react-native';
import { act } from 'react-test-renderer';
import App from './App';
import { apiRequest } from './src/api/client';

jest.mock('./src/api/client', () => ({ apiRequest: jest.fn() }));

let capturedListener;
jest.mock('expo-notifications', () => ({
  addNotificationResponseReceivedListener: jest.fn((cb) => {
    capturedListener = cb;
    return { remove: jest.fn() };
  }),
}));

test('tapping a push notification navigates to PlayerMatch with the eventId from its data payload', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/99/bracket') return Promise.resolve({ matches: [], standings: null });
    if (path === '/events/99/players') return Promise.resolve([]);
    return Promise.resolve({});
  });

  await render(<App />);

  // Starts on the Entry screen.
  expect(screen.getByText('Create Event')).toBeTruthy();

  expect(typeof capturedListener).toBe('function');
  await act(async () => {
    capturedListener({ notification: { request: { content: { data: { eventId: 99 } } } } });
  });

  // Navigating to PlayerMatch with only an eventId (no playerId/deviceSessionToken,
  // since a push notification carries no player session) still renders — it will
  // show the "waiting to be assigned" state because playerId is undefined.
  await waitFor(() => expect(screen.getByText(/Waiting to be assigned/)).toBeTruthy());
});
