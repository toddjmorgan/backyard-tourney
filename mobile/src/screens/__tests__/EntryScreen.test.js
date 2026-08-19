import { render, screen } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import EntryScreen from '../EntryScreen';

test('renders Create Event and Join Event actions', async () => {
  await render(
    <NavigationContainer>
      <EntryScreen navigation={{ navigate: jest.fn() }} />
    </NavigationContainer>
  );
  expect(screen.getByText('Create Event')).toBeTruthy();
  expect(screen.getByText('Join Event')).toBeTruthy();
});
