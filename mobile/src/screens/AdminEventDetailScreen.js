import { useState, useCallback } from 'react';
import { View, Text, TextInput, Pressable, FlatList } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function AdminEventDetailScreen({ navigation, route }) {
  const { eventId, adminToken } = route.params;
  const [event, setEvent] = useState(null);
  const [players, setPlayers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [teamName, setTeamName] = useState('');
  const [offlineMessage, setOfflineMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      // Correction: GET /events/:id requires requireAdmin + ownership check
      // (fixed during Task 5's backend review — it used to leak join_code to
      // any unauthenticated caller who could guess a numeric event id), so this
      // fetch must include the admin token or it will 401.
      setEvent(await apiRequest(`/events/${eventId}`, { token: adminToken }));
      setPlayers(await apiRequest(`/events/${eventId}/players`));
      setTeams(await apiRequest(`/events/${eventId}/teams`));
      setOfflineMessage(null);
    } catch (err) {
      // A network failure keeps whatever we already loaded on screen instead
      // of clearing it; a real error (bad auth, 500, etc.) still propagates.
      if (!err.isOffline) throw err;
      setOfflineMessage(err.message);
    }
  }, [eventId, adminToken]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  async function createTeam() {
    await apiRequest(`/events/${eventId}/teams`, { method: 'POST', token: adminToken, body: { name: teamName } });
    setTeamName('');
    load();
  }

  async function assign(playerId, teamId) {
    await apiRequest(`/events/${eventId}/teams/${teamId}/assign`, { method: 'POST', token: adminToken, body: { playerId } });
    load();
  }

  async function start() {
    await apiRequest(`/events/${eventId}/start`, { method: 'POST', token: adminToken });
    navigation.navigate('AdminBracket', { eventId, adminToken });
  }

  if (!event) return <Text>{offlineMessage || 'Loading…'}</Text>;

  return (
    <View style={{ padding: 16, gap: 12 }}>
      {offlineMessage && <Text>{offlineMessage}</Text>}
      <Text>{event.name} (ID: {event.id}) — code: {event.join_code}</Text>
      <TextInput placeholder="Team name" value={teamName} onChangeText={setTeamName} />
      <Pressable onPress={createTeam}><Text>Add team</Text></Pressable>
      <FlatList
        data={players}
        keyExtractor={(p) => String(p.id)}
        renderItem={({ item }) => (
          <View style={{ gap: 4 }}>
            <Text>{item.name} {item.team_id ? `(team ${item.team_id})` : '(unassigned)'}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {teams.map((t) => (
                <Pressable key={t.id} onPress={() => assign(item.id, t.id)}>
                  <Text>{t.name}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      />
      <Pressable onPress={start}><Text>Start Event</Text></Pressable>
    </View>
  );
}
