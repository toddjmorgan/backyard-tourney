import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import AdminLoginScreen from '../AdminLoginScreen';
import { apiRequest } from '../../api/client';
import { registerForPush } from '../../push/registerForPush';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('../../push/registerForPush', () => ({ registerForPush: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
});

test('after verifying, registers for push and sends the token to the admin-authenticated push-token endpoint, then navigates', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/auth/request-link') return Promise.resolve({ ok: true });
    if (path === '/auth/verify') return Promise.resolve({ authToken: 'admin-tok' });
    return Promise.resolve({ ok: true });
  });
  registerForPush.mockResolvedValue('ExponentPushToken[xyz]');
  const navigate = jest.fn();

  await render(<AdminLoginScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Email'), 'admin@example.com');
  await fireEvent.press(screen.getByText('Send login link'));

  await waitFor(() => expect(screen.getByPlaceholderText('Code from email')).toBeTruthy());

  await fireEvent.changeText(screen.getByPlaceholderText('Code from email'), '123456');
  await fireEvent.press(screen.getByText('Log in'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/auth/push-token', {
      method: 'POST',
      token: 'admin-tok',
      body: { expoPushToken: 'ExponentPushToken[xyz]' },
    })
  );
  expect(navigate).toHaveBeenCalledWith('CreateEvent', { adminToken: 'admin-tok' });
});

test('IMPORTANT: login still succeeds when registerForPush throws instead of resolving (e.g. missing EAS projectId)', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/auth/request-link') return Promise.resolve({ ok: true });
    if (path === '/auth/verify') return Promise.resolve({ authToken: 'admin-tok' });
    return Promise.resolve({ ok: true });
  });
  registerForPush.mockRejectedValue(new Error('No projectId configured'));
  const navigate = jest.fn();
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

  await render(<AdminLoginScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Email'), 'admin@example.com');
  await fireEvent.press(screen.getByText('Send login link'));
  await waitFor(() => expect(screen.getByPlaceholderText('Code from email')).toBeTruthy());
  await fireEvent.changeText(screen.getByPlaceholderText('Code from email'), '123456');
  await fireEvent.press(screen.getByText('Log in'));

  await waitFor(() => expect(navigate).toHaveBeenCalledWith('CreateEvent', { adminToken: 'admin-tok' }));
  expect(apiRequest).not.toHaveBeenCalledWith('/auth/push-token', expect.anything());
  consoleError.mockRestore();
});

test('does not call the push-token endpoint when push permission is denied', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/auth/request-link') return Promise.resolve({ ok: true });
    if (path === '/auth/verify') return Promise.resolve({ authToken: 'admin-tok' });
    return Promise.resolve({ ok: true });
  });
  registerForPush.mockResolvedValue(null);
  const navigate = jest.fn();

  await render(<AdminLoginScreen navigation={{ navigate }} />);

  await fireEvent.changeText(screen.getByPlaceholderText('Email'), 'admin@example.com');
  await fireEvent.press(screen.getByText('Send login link'));
  await waitFor(() => expect(screen.getByPlaceholderText('Code from email')).toBeTruthy());
  await fireEvent.changeText(screen.getByPlaceholderText('Code from email'), '123456');
  await fireEvent.press(screen.getByText('Log in'));

  await waitFor(() => expect(navigate).toHaveBeenCalledWith('CreateEvent', { adminToken: 'admin-tok' }));
  expect(apiRequest).not.toHaveBeenCalledWith('/auth/push-token', expect.anything());
});
