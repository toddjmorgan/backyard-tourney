import { useCallback, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

const POLL_INTERVAL_MS = 4000;

export default function PlayerMatchScreen({ route }) {
  // The join flow (JoinEventScreen) never passes a teamId — a player has no
  // team until the admin assigns one later via the team-picker. So teamId is
  // resolved here at runtime from the public /players list (keyed by
  // playerId, which the join flow does pass), re-checked on every load/poll
  // so this screen naturally starts finding the match once the admin assigns
  // a team, with no manual refresh or re-navigation required.
  const { eventId, deviceSessionToken, playerId } = route.params;
  const [matches, setMatches] = useState([]);
  const [teamId, setTeamId] = useState(null);
  const [teamAScore, setTeamAScore] = useState('');
  const [teamBScore, setTeamBScore] = useState('');
  const [offlineMessage, setOfflineMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const [bracketRes, players] = await Promise.all([
        apiRequest(`/events/${eventId}/bracket`),
        apiRequest(`/events/${eventId}/players`),
      ]);
      setMatches(bracketRes.matches);
      const me = players.find((p) => p.id === playerId);
      setTeamId(me ? me.team_id : null);
      setOfflineMessage(null);
    } catch (err) {
      // A network failure (no connection) is distinct from a real error: keep
      // showing whatever match data we already have instead of clearing it,
      // and let a genuine server/error response still propagate as before.
      if (!err.isOffline) throw err;
      setOfflineMessage(err.message);
    }
  }, [eventId, playerId]);

  useFocusEffect(
    useCallback(() => {
      load();
      const interval = setInterval(load, POLL_INTERVAL_MS);
      return () => clearInterval(interval);
    }, [load])
  );

  const myMatch = matches.find(
    (m) =>
      teamId != null &&
      (m.team_a_id === teamId || m.team_b_id === teamId) &&
      ['pending', 'awaiting_confirmation'].includes(m.status)
  );

  async function report() {
    await apiRequest(`/matches/${myMatch.id}/report`, {
      method: 'POST',
      token: deviceSessionToken,
      body: { teamAScore: parseInt(teamAScore, 10), teamBScore: parseInt(teamBScore, 10) },
    });
    load();
  }

  async function confirm() {
    await apiRequest(`/matches/${myMatch.id}/confirm`, { method: 'POST', token: deviceSessionToken });
    load();
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      {offlineMessage && <Text>{offlineMessage}</Text>}
      {teamId == null ? (
        <Text>Waiting to be assigned to a team.</Text>
      ) : !myMatch ? (
        <Text>No match ready yet — check back soon.</Text>
      ) : (
        <>
          <Text>Match vs team {myMatch.team_a_id === teamId ? myMatch.team_b_id : myMatch.team_a_id}</Text>
          {myMatch.status === 'pending' && (
            <>
              <TextInput placeholder="Your team score" value={teamAScore} onChangeText={setTeamAScore} keyboardType="numeric" />
              <TextInput placeholder="Opponent score" value={teamBScore} onChangeText={setTeamBScore} keyboardType="numeric" />
              <Pressable onPress={report}><Text>Report Score</Text></Pressable>
            </>
          )}
          {myMatch.status === 'awaiting_confirmation' && myMatch.reported_by_team_id !== teamId && (
            <Pressable onPress={confirm}><Text>Confirm Score</Text></Pressable>
          )}
        </>
      )}
    </View>
  );
}
