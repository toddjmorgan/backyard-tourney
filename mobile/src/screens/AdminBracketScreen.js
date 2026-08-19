import { useCallback, useState } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function AdminBracketScreen({ navigation, route }) {
  const { eventId, adminToken } = route.params;
  const [matches, setMatches] = useState([]);
  const [standings, setStandings] = useState(null);
  const [offlineMessage, setOfflineMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest(`/events/${eventId}/bracket`);
      setMatches(res.matches);
      setStandings(res.standings);
      setOfflineMessage(null);
    } catch (err) {
      // A network failure keeps whatever matches/standings are already on
      // screen instead of clearing them; a real error still propagates.
      if (!err.isOffline) throw err;
      setOfflineMessage(err.message);
    }
  }, [eventId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <View style={{ padding: 16 }}>
      {offlineMessage && <Text>{offlineMessage}</Text>}
      {standings && (
        <FlatList
          data={standings}
          keyExtractor={(s) => String(s.teamId)}
          renderItem={({ item }) => <Text>Team {item.teamId}: {item.wins}-{item.losses}</Text>}
        />
      )}
      <FlatList
        data={matches}
        keyExtractor={(m) => String(m.id)}
        renderItem={({ item }) => (
          <View>
            <Text>Match {item.id}: {item.team_a_id} vs {item.team_b_id} — {item.status}</Text>
            {item.status === 'disputed' && (
              <Pressable onPress={() => navigation.navigate('AdminMatchOverride', { match: item, eventId, adminToken })}>
                <Text>Resolve dispute</Text>
              </Pressable>
            )}
          </View>
        )}
      />
    </View>
  );
}
