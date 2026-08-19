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

  fireEvent.press(screen.getByText('The Bean Bandits'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith(
      '/events/42/teams/3/assign',
      { method: 'POST', token: 'tok', body: { playerId: 7 } }
    )
  );
});
