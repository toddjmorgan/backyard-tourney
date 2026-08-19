import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import AdminEventDetailScreen from '../AdminEventDetailScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

function mockApi() {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/42') {
      return Promise.resolve({ id: 42, name: 'Cornhole Classic', join_code: 'CORN-1234' });
    }
    if (path === '/events/42/players') {
      return Promise.resolve([{ id: 7, name: 'Todd', team_id: null }]);
    }
    if (path === '/events/42/teams') {
      return Promise.resolve([{ id: 3, name: 'The Bean Bandits' }]);
    }
    return Promise.resolve({ ok: true });
  });
}

test('tapping a team name for a player calls assign with that player id and team id', async () => {
  mockApi();

  await render(
    <NavigationContainer>
      <AdminEventDetailScreen
        navigation={{ navigate: jest.fn() }}
        route={{ params: { eventId: 42, adminToken: 'tok' } }}
      />
    </NavigationContainer>
  );

  await waitFor(() => expect(screen.getByText('The Bean Bandits')).toBeTruthy());

  // Players are required to type the numeric event id on JoinEventScreen
  // alongside the join code, so the admin needs to see it somewhere too.
  expect(screen.getByText(/ID: 42/)).toBeTruthy();

  fireEvent.press(screen.getByText('The Bean Bandits'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      '/events/42/teams/3/assign',
      { method: 'POST', token: 'tok', body: { playerId: 7 } }
    )
  );
});

test('a network failure partway through load keeps whatever already loaded and shows an offline message', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/42') {
      return Promise.resolve({ id: 42, name: 'Cornhole Classic', join_code: 'CORN-1234' });
    }
    // Everything after the event itself fails offline — the event name
    // already fetched should still render, alongside the retry message.
    const err = new Error('You appear to be offline. Check your connection and try again.');
    err.isOffline = true;
    return Promise.reject(err);
  });

  await render(
    <NavigationContainer>
      <AdminEventDetailScreen
        navigation={{ navigate: jest.fn() }}
        route={{ params: { eventId: 42, adminToken: 'tok' } }}
      />
    </NavigationContainer>
  );

  await waitFor(() => expect(screen.getByText(/offline/i)).toBeTruthy());
  expect(screen.getByText(/Cornhole Classic/)).toBeTruthy();
});
