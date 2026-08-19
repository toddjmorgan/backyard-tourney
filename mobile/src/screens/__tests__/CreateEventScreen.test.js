import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import CreateEventScreen from '../CreateEventScreen';
import { apiRequest } from '../../api/client';

jest.mock('../../api/client', () => ({ apiRequest: jest.fn() }));

test('submitting the form creates an event and navigates to the detail screen with the join code', async () => {
  apiRequest.mockResolvedValue({ id: 42, joinCode: 'CORN-1234' });
  const navigate = jest.fn();

  await render(<CreateEventScreen navigation={{ navigate }} route={{ params: { adminToken: 'tok' } }} />);

  fireEvent.changeText(screen.getByPlaceholderText('Event name'), 'Cornhole Classic');
  fireEvent.changeText(screen.getByPlaceholderText('Sport'), 'Cornhole');
  fireEvent.press(screen.getByText('Create'));

  await waitFor(() => expect(navigate).toHaveBeenCalledWith('AdminEventDetail', { eventId: 42, adminToken: 'tok' }));
});
