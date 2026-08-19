import { useCallback, useState } from 'react';
import { View, Text, Pressable, FlatList } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { apiRequest } from '../api/client';

export default function AdminBracketScreen({ navigation, route }) {
  const { eventId, adminToken } = route.params;
  const [matches, setMatches] = useState([]);
  const [standings, setStandings] = useState(null);

  const load = useCallback(async () => {
    const res = await apiRequest(`/events/${eventId}/bracket`);
    setMatches(res.matches);
    setStandings(res.standings);
  }, [eventId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <View style={{ padding: 16 }}>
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
