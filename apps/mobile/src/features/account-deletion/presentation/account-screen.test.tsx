import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import i18n from '@mobile/i18n';
import { AccountScreen } from './account-screen';

const mockOnline = jest.fn(async () => true);
jest.mock('@mobile/shared/infrastructure/is-online', () => ({ isOnline: () => mockOnline() }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));

beforeAll(async () => {
  process.env.EXPO_PUBLIC_ACCOUNT_DELETION_URL = 'https://yoyos.example/eliminar-cuenta';
  await i18n.changeLanguage('es');
});

test('asking for the deletion only opens the public page', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  await render(<AccountScreen name="Rosa" onBack={() => {}} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Solicitar eliminación de cuenta' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith('https://yoyos.example/eliminar-cuenta'));
});

test('without connection it says the page could not be opened', async () => {
  mockOnline.mockResolvedValueOnce(false);
  await render(<AccountScreen name="Rosa" onBack={() => {}} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Solicitar eliminación de cuenta' }));
  expect(await screen.findByText('No se pudo abrir la página. Revisa tu conexión e inténtalo de nuevo.')).toBeTruthy();
});
