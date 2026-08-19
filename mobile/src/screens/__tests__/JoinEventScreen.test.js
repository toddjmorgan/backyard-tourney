import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import JoinEventScreen from '../JoinEventScreen';
import { apiRequest } from '../../api/client';
import { registerForPush } from '../../push/registerForPush';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('../../push/registerForPush', () => ({ registerForPush: jest.fn() }));

test('joining registers for push and includes the token in the join request, then navigates to PlayerMatch', async () => {
  registerForPush.mockResolvedValue('ExponentPushToken[xyz]');
  apiRequest.mockResolvedValue({ deviceSessionToken: 'sess-tok', playerId: 7 });
  const navigate = jest.fn();

  await render(<JoinEventScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Event ID'), '42');
  await fireEvent.changeText(screen.getByPlaceholderText('Join code'), 'CORN-1234');
  await fireEvent.changeText(screen.getByPlaceholderText('Your name'), 'Todd');
  await fireEvent.press(screen.getByText('Join'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/events/42/join', {
      method: 'POST',
      body: { joinCode: 'CORN-1234', name: 'Todd', expoPushToken: 'ExponentPushToken[xyz]' },
    })
  );
  expect(navigate).toHaveBeenCalledWith('PlayerMatch', {
    eventId: '42',
    deviceSessionToken: 'sess-tok',
    playerId: 7,
  });
});

test('IMPORTANT: joining still works when registerForPush throws (e.g. missing EAS projectId) instead of resolving', async () => {
  registerForPush.mockRejectedValue(new Error('No projectId configured'));
  apiRequest.mockResolvedValue({ deviceSessionToken: 'sess-tok', playerId: 7 });
  const navigate = jest.fn();
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await render(<JoinEventScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Event ID'), '42');
  await fireEvent.changeText(screen.getByPlaceholderText('Join code'), 'CORN-1234');
  await fireEvent.changeText(screen.getByPlaceholderText('Your name'), 'Todd');
  await fireEvent.press(screen.getByText('Join'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/events/42/join', {
      method: 'POST',
      body: { joinCode: 'CORN-1234', name: 'Todd', expoPushToken: null },
    })
  );
  expect(navigate).toHaveBeenCalledWith('PlayerMatch', {
    eventId: '42',
    deviceSessionToken: 'sess-tok',
    playerId: 7,
  });
  consoleError.mockRestore();
});

test('joining still works when push permission is denied (registerForPush resolves null)', async () => {
  registerForPush.mockResolvedValue(null);
  apiRequest.mockResolvedValue({ deviceSessionToken: 'sess-tok', playerId: 7 });
  const navigate = jest.fn();

  await render(<JoinEventScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Event ID'), '42');
  await fireEvent.changeText(screen.getByPlaceholderText('Join code'), 'CORN-1234');
  await fireEvent.changeText(screen.getByPlaceholderText('Your name'), 'Todd');
  await fireEvent.press(screen.getByText('Join'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/events/42/join', {
      method: 'POST',
      body: { joinCode: 'CORN-1234', name: 'Todd', expoPushToken: null },
    })
  );
});
