import { useState } from 'react';
import { View, TextInput, Pressable, Text } from 'react-native';
import { apiRequest } from '../api/client';
import { registerForPush } from '../push/registerForPush';

export default function AdminLoginScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [linkRequested, setLinkRequested] = useState(false);

  async function requestLink() {
    await apiRequest('/auth/request-link', { method: 'POST', body: { email } });
    setLinkRequested(true);
  }

  async function verify() {
    const res = await apiRequest('/auth/verify', { method: 'POST', body: { email, token } });
    const expoPushToken = await registerForPush();
    if (expoPushToken) {
      await apiRequest('/auth/push-token', { method: 'POST', token: res.authToken, body: { expoPushToken } });
    }
    navigation.navigate('CreateEvent', { adminToken: res.authToken });
  }

  return (
    <View style={{ padding: 16, gap: 12 }}>
      <TextInput placeholder="Email" value={email} onChangeText={setEmail} autoCapitalize="none" />
      {!linkRequested ? (
        <Pressable onPress={requestLink}><Text>Send login link</Text></Pressable>
      ) : (
        <>
          <TextInput placeholder="Code from email" value={token} onChangeText={setToken} />
          <Pressable onPress={verify}><Text>Log in</Text></Pressable>
        </>
      )}
    </View>
  );
}
