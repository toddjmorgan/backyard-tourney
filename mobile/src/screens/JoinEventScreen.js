import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';
import { registerForPush } from '../push/registerForPush';

export default function JoinEventScreen({ navigation }) {
  const [eventId, setEventId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [name, setName] = useState('');

  async function join() {
    // Push registration is best-effort only — app.json isn't fully
    // configured for push on every environment (no real EAS projectId yet,
    // see mobile/README.md), so registerForPush() can throw there (or on
    // any other device/permissions issue). A throw here must never block
    // joining the event, same as a denied permission (which already
    // resolves to null rather than throwing).
    let expoPushToken = null;
    try {
      expoPushToken = await registerForPush();
    } catch (err) {
      console.error('registerForPush failed; joining without push:', err);
    }
    const res = await apiRequest(`/events/${eventId}/join`, { method: 'POST', body: { joinCode, name, expoPushToken } });
    navigation.navigate('PlayerMatch', { eventId, deviceSessionToken: res.deviceSessionToken, playerId: res.playerId });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Event ID" value={eventId} onChangeText={setEventId} keyboardType="numeric" />
      <TextInput placeholder="Join code" value={joinCode} onChangeText={setJoinCode} autoCapitalize="characters" />
      <TextInput placeholder="Your name" value={name} onChangeText={setName} />
      <Pressable onPress={join}><Text>Join</Text></Pressable>
    </View>
  );
}
