import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function AdminMatchOverrideScreen({ navigation, route }) {
  const { match, adminToken } = route.params;
  const [teamAScore, setTeamAScore] = useState(String(match.team_a_score ?? ''));
  const [teamBScore, setTeamBScore] = useState(String(match.team_b_score ?? ''));

  async function submit() {
    const a = parseInt(teamAScore, 10);
    const b = parseInt(teamBScore, 10);
    const winnerTeamId = a > b ? match.team_a_id : match.team_b_id;
    await apiRequest(`/admin/matches/${match.id}/override`, {
      method: 'POST',
      token: adminToken,
      body: { teamAScore: a, teamBScore: b, winnerTeamId },
    });
    navigation.goBack();
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput value={teamAScore} onChangeText={setTeamAScore} keyboardType="numeric" />
      <TextInput value={teamBScore} onChangeText={setTeamBScore} keyboardType="numeric" />
      <Pressable onPress={submit}><Text>Save final score</Text></Pressable>
    </View>
  );
}
