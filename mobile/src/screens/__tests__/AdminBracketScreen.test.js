import { render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import AdminBracketScreen from '../AdminBracketScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

test('shows disputed matches with a resolve action', async () => {
  apiRequest.mockResolvedValue({
    matches: [{ id: 1, status: 'disputed', team_a_id: 1, team_b_id: 2, team_a_score: 21, team_b_score: 19 }],
    standings: null,
  });

  await render(
    <NavigationContainer>
      <AdminBracketScreen navigation={{ navigate: jest.fn() }} route={{ params: { eventId: 5, adminToken: 'tok' } }} />
    </NavigationContainer>
  );

  await waitFor(() => expect(screen.getByText(/Resolve/)).toBeTruthy());
});
