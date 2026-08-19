import { useCallback, useState } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

const POLL_INTERVAL_MS = 4000;

// One row per actionable match. In round robin every match is simultaneously
// in round 1, so a team can have several actionable matches at once (e.g.
// playing 3 opponents) — this renders each independently with its own score
// inputs and Report/Confirm/Dispute controls, rather than picking an
// arbitrary single "my match" via .find().
function MatchRow({ match, teamId, deviceSessionToken, onDone }) {
  const [myScoreInput, setMyScoreInput] = useState('');
  const [opponentScoreInput, setOpponentScoreInput] = useState('');

  const iAmTeamA = match.team_a_id === teamId;
  const opponentTeamId = iAmTeamA ? match.team_b_id : match.team_a_id;

  async function report() {
    // The inputs are always labeled "Your team score"/"Opponent score"
    // relative to whichever side of the match this player's team is on — they
    // are NOT always team A's/team B's score. If this player's team is
    // team_b_id, "your score" belongs in teamBScore, not teamAScore, or the
    // backend's team_a_score > team_b_score winner computation silently picks
    // the wrong winner.
    const mine = parseInt(myScoreInput, 10);
    const theirs = parseInt(opponentScoreInput, 10);
    await apiRequest(`/matches/${match.id}/report`, {
      method: 'POST',
      token: deviceSessionToken,
      body: {
        teamAScore: iAmTeamA ? mine : theirs,
        teamBScore: iAmTeamA ? theirs : mine,
      },
    });
    onDone();
  }

  async function confirm() {
    await apiRequest(`/matches/${match.id}/confirm`, { method: 'POST', token: deviceSessionToken });
    onDone();
  }

  async function dispute() {
    await apiRequest(`/matches/${match.id}/dispute`, { method: 'POST', token: deviceSessionToken });
    onDone();
  }

  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <Text>Match vs team {opponentTeamId}</Text>
      {match.status === 'pending' && (
        <>
          <TextInput
            placeholder="Your team score"
            value={myScoreInput}
            onChangeText={setMyScoreInput}
            keyboardType="numeric"
          />
          <TextInput
            placeholder="Opponent score"
            value={opponentScoreInput}
            onChangeText={setOpponentScoreInput}
            keyboardType="numeric"
          />
          <Pressable onPress={report}>
            <Text>Report Score</Text>
          </Pressable>
        </>
      )}
      {match.status === 'awaiting_confirmation' && match.reported_by_team_id !== teamId && (
        <>
          <Text>
            Reported score: {match.team_a_score} - {match.team_b_score}
          </Text>
          <Pressable onPress={confirm}>
            <Text>Confirm Score</Text>
          </Pressable>
          <Pressable onPress={dispute}>
            <Text>Dispute</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

export default function PlayerMatchScreen({ route }) {
  // The join flow (JoinEventScreen) never passes a teamId — a player has no
  // team until the admin assigns one later via the team-picker. So teamId is
  // resolved here at runtime from the public /players list (keyed by
  // playerId, which the join flow does pass), re-checked on every load/poll
  // so this screen naturally starts finding matches once the admin assigns
  // a team, with no manual refresh or re-navigation required.
  const { eventId, deviceSessionToken, playerId } = route.params;
  const [matches, setMatches] = useState([]);
  const [teamId, setTeamId] = useState(null);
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

  // All of the team's actionable matches, not just the first — in round
  // robin every match is simultaneously in round 1, so there can be several.
  const myMatches = matches.filter(
    (m) =>
      teamId != null &&
      // Both slots must be filled — a bye winner advanced into a next-round
      // match immediately has team_a_id/team_b_id set on their own side, but
      // the other slot stays null until the feeding match on that side is
      // actually played and confirmed. Treating a half-filled match as
      // actionable would let the bye team "report" a score against a
      // nonexistent opponent before that opponent ever arrives.
      m.team_a_id != null &&
      m.team_b_id != null &&
      (m.team_a_id === teamId || m.team_b_id === teamId) &&
      ['pending', 'awaiting_confirmation'].includes(m.status)
  );

  return (
    <View style={{ padding: 16, gap: 12 }}>
      {offlineMessage && <Text>{offlineMessage}</Text>}
      {teamId == null ? (
        <Text>Waiting to be assigned to a team.</Text>
      ) : myMatches.length === 0 ? (
        <Text>No match ready yet — check back soon.</Text>
      ) : (
        myMatches.map((m) => (
          <MatchRow
            key={m.id}
            match={m}
            teamId={teamId}
            deviceSessionToken={deviceSessionToken}
            onDone={load}
          />
        ))
      )}
    </View>
  );
}
