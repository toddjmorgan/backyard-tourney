import { View, Text, Pressable } from 'react-native';

export default function EntryScreen({ navigation }) {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16 }}>
      <Pressable onPress={() => navigation.navigate('CreateEvent')}>
        <Text>Create Event</Text>
      </Pressable>
      <Pressable onPress={() => navigation.navigate('JoinEvent')}>
        <Text>Join Event</Text>
      </Pressable>
    </View>
  );
}
