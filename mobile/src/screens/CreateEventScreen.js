import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';

export default function CreateEventScreen({ navigation, route }) {
  const { adminToken } = route.params;
  const [name, setName] = useState('');
  const [sportLabel, setSportLabel] = useState('');
  const [format, setFormat] = useState('round_robin');

  async function handleCreate() {
    const res = await apiRequest('/events', {
      method: 'POST',
      token: adminToken,
      body: { name, sportLabel, format, winConditionLabel: '' },
    });
    navigation.navigate('AdminEventDetail', { eventId: res.id, adminToken });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Event name" value={name} onChangeText={setName} />
      <TextInput placeholder="Sport" value={sportLabel} onChangeText={setSportLabel} />
      <Pressable onPress={() => setFormat('round_robin')}>
        <Text>Round Robin {format === 'round_robin' ? '✓' : ''}</Text>
      </Pressable>
      <Pressable onPress={() => setFormat('single_elim')}>
        <Text>Single Elimination {format === 'single_elim' ? '✓' : ''}</Text>
      </Pressable>
      <Pressable onPress={handleCreate}>
        <Text>Create</Text>
      </Pressable>
    </View>
  );
}
