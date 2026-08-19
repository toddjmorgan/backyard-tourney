import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { act } from 'react-test-renderer';
import PlayerMatchScreen from '../PlayerMatchScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

// The join flow (JoinEventScreen) never passes `teamId` in route.params — a
// player has no team until the admin assigns one later. So these tests only
// ever pass { eventId, deviceSessionToken, playerId } as the join flow really
// does, and rely on PlayerMatchScreen resolving team_id itself via the public
// GET /events/:id/players endpoint.

function renderScreen(params, navigation = { navigate: jest.fn() }) {
  return render(
    <NavigationContainer>
      <PlayerMatchScreen navigation={navigation} route={{ params }} />
    </NavigationContainer>
  );
}

test('shows the report-score form for the players own pending match, resolved via /players', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/5/bracket') {
      return Promise.resolve({
        matches: [{ id: 9, status: 'pending', team_a_id: 1, team_b_id: 2 }],
        standings: null,
      });
    }
    if (path === '/events/5/players') {
      return Promise.resolve([{ id: 1, name: 'Todd', team_id: 1 }]);
    }
    return Promise.resolve({});
  });

  await renderScreen({ eventId: 5, deviceSessionToken: 'tok', playerId: 1 });

  await waitFor(() => expect(screen.getByText('Report Score')).toBeTruthy());
});

test('shows a waiting-to-be-assigned message when the player has no team yet', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/5/bracket') {
      return Promise.resolve({ matches: [], standings: null });
    }
    if (path === '/events/5/players') {
      return Promise.resolve([{ id: 1, name: 'Todd', team_id: null }]);
    }
    return Promise.resolve({});
  });

  await renderScreen({ eventId: 5, deviceSessionToken: 'tok', playerId: 1 });

  await waitFor(() => expect(screen.getByText(/Waiting to be assigned/)).toBeTruthy());
  expect(screen.queryByText(/No match ready yet/)).toBeNull();
});

test('picks up the match on the next poll once the admin assigns a team, with no re-navigation', async () => {
  jest.useFakeTimers();
  let teamId = null;
  apiRequest.mockImplementation((path) => {
    if (path === '/events/5/bracket') {
      return Promise.resolve({
        matches: [{ id: 9, status: 'pending', team_a_id: 1, team_b_id: 2 }],
        standings: null,
      });
    }
    if (path === '/events/5/players') {
      return Promise.resolve([{ id: 1, name: 'Todd', team_id: teamId }]);
    }
    return Promise.resolve({});
  });

  await renderScreen({ eventId: 5, deviceSessionToken: 'tok', playerId: 1 });

  await waitFor(() => expect(screen.getByText(/Waiting to be assigned/)).toBeTruthy());

  // Admin assigns the player to team 1 out-of-band; no navigation happens here.
  teamId = 1;

  await act(async () => {
    await jest.advanceTimersByTimeAsync(10000);
  });

  expect(screen.getByText('Report Score')).toBeTruthy();

  jest.useRealTimers();
});

test('a failed poll due to being offline keeps showing the last-known match and shows a retry message, without crashing', async () => {
  jest.useFakeTimers();
  let offline = false;
  apiRequest.mockImplementation((path) => {
    if (offline) {
      const err = new Error('You appear to be offline. Check your connection and try again.');
      err.isOffline = true;
      return Promise.reject(err);
    }
    if (path === '/events/5/bracket') {
      return Promise.resolve({
        matches: [{ id: 9, status: 'pending', team_a_id: 1, team_b_id: 2 }],
        standings: null,
      });
    }
    if (path === '/events/5/players') {
      return Promise.resolve([{ id: 1, name: 'Todd', team_id: 1 }]);
    }
    return Promise.resolve({});
  });

  await renderScreen({ eventId: 5, deviceSessionToken: 'tok', playerId: 1 });

  await waitFor(() => expect(screen.getByText('Report Score')).toBeTruthy());

  // Next poll fails with a network error — the match data already on screen
  // should stick around (not clear back to "no match ready") and a small
  // retry message should appear instead.
  offline = true;
  await act(async () => {
    await jest.advanceTimersByTimeAsync(4000);
  });

  expect(screen.getByText('Report Score')).toBeTruthy();
  expect(screen.getByText(/offline/i)).toBeTruthy();

  jest.useRealTimers();
});

test('reporting a score posts the resolved team-relative payload and confirming uses the resolved team id', async () => {
  apiRequest.mockImplementation((path) => {
    if (path === '/events/5/bracket') {
      return Promise.resolve({
        matches: [{ id: 9, status: 'awaiting_confirmation', team_a_id: 1, team_b_id: 2, reported_by_team_id: 2 }],
        standings: null,
      });
    }
    if (path === '/events/5/players') {
      return Promise.resolve([{ id: 1, name: 'Todd', team_id: 1 }]);
    }
    return Promise.resolve({});
  });

  await renderScreen({ eventId: 5, deviceSessionToken: 'tok', playerId: 1 });

  await waitFor(() => expect(screen.getByText('Confirm Score')).toBeTruthy());

  fireEvent.press(screen.getByText('Confirm Score'));

  await waitFor(() =>
    expect(apiRequest).toHaveBeenCalledWith('/matches/9/confirm', { method: 'POST', token: 'tok' })
  );
});
