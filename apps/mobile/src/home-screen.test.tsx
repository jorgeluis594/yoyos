import { fireEvent, render } from '@testing-library/react-native';
import HomeScreen from '@mobile/app/(tabs)/index';
import '@mobile/i18n';
import { sellerPermissions } from '@mobile/features/users/application/permissions.fixture';

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockSignOut = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate }), useFocusEffect: jest.fn() }));
const mockController = jest.fn(() => null);
jest.mock('@mobile/composition/payment-reader-controller', () => ({ paymentReaderControllerFor: () => mockController() }));
let mockPermissions: readonly string[] | null = null;
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('@mobile/features/users/presentation/access-provider', () => ({ useAccess: () => ({
  state: { status: 'ready', features: [], permissions: mockPermissions ?? jest.requireActual('@mobile/features/users/application/permissions.fixture').adminPermissions, company: { id: 'c1', name: 'Mi tienda', country: 'PE' }, user: { id: 'u1', name: 'Ana' } }, signOut: mockSignOut,
}) }));

test('home opens order and catalog tasks and preserves sign out', () => {
  const screen = render(<HomeScreen />);
  expect(screen.getByText(/o agrega uno nuevo\./)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: /Nueva venta/ }));
  expect(mockPush).toHaveBeenLastCalledWith('/orders/new');
  fireEvent.press(screen.getByRole('button', { name: /Ver pedidos/ }));
  expect(mockNavigate).toHaveBeenLastCalledWith('/orders');
  fireEvent.press(screen.getByRole('button', { name: /Ver productos/ }));
  expect(mockNavigate).toHaveBeenLastCalledWith('/products');
  fireEvent.press(screen.getByRole('button', { name: /Agregar producto/ }));
  expect(mockPush).toHaveBeenLastCalledWith('/products/new');
  fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));
  expect(mockSignOut).toHaveBeenCalledTimes(1);
});

test('Inicio hides adding products and the reader indicator', () => {
  mockPermissions = sellerPermissions;
  mockController.mockClear();
  const screen = render(<HomeScreen />);
  expect(screen.queryByRole('button', { name: /Agregar producto/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Ver productos/ })).toBeTruthy();
  expect(mockController).not.toHaveBeenCalled();
  expect(screen.getByText('Consulta tus productos y revisa precios y stock.')).toBeTruthy();
  expect(screen.queryByText(/agrega uno nuevo/)).toBeNull();
  mockPermissions = null;
});
