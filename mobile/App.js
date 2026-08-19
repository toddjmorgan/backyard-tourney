import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import EntryScreen from './src/screens/EntryScreen';
import AdminLoginScreen from './src/screens/AdminLoginScreen';
import CreateEventScreen from './src/screens/CreateEventScreen';
import AdminEventDetailScreen from './src/screens/AdminEventDetailScreen';
import AdminBracketScreen from './src/screens/AdminBracketScreen';
import AdminMatchOverrideScreen from './src/screens/AdminMatchOverrideScreen';
import JoinEventScreen from './src/screens/JoinEventScreen';
import PlayerMatchScreen from './src/screens/PlayerMatchScreen';

const Stack = createNativeStackNavigator();

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="Entry">
        <Stack.Screen name="Entry" component={EntryScreen} options={{ title: 'Backyard Tourney' }} />
        <Stack.Screen name="AdminLogin" component={AdminLoginScreen} />
        <Stack.Screen name="CreateEvent" component={CreateEventScreen} />
        <Stack.Screen name="AdminEventDetail" component={AdminEventDetailScreen} />
        <Stack.Screen name="AdminBracket" component={AdminBracketScreen} />
        <Stack.Screen name="AdminMatchOverride" component={AdminMatchOverrideScreen} />
        <Stack.Screen name="JoinEvent" component={JoinEventScreen} />
        <Stack.Screen name="PlayerMatch" component={PlayerMatchScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
