import { render, screen } from '@testing-library/react-native';
import AppTabs from './app-tabs';
import '@mobile/i18n';
import { adminPermissions, sellerPermissions, warehouseKeeperPermissions } from '@mobile/features/users/application/permissions.fixture';

let mockPermissions: readonly string[] = [];
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: jest.fn() }), usePathname: () => '/' }));
jest.mock('expo-router/unstable-native-tabs', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  function Trigger({ children }: { children: React.ReactNode }) { return <>{children}</>; }
  Trigger.Label = function Label({ children }: { children: React.ReactNode }) { return <MockText>{children}</MockText>; };
  Trigger.Icon = function Icon() { return null; };
  function NativeTabs({ children }: { children: React.ReactNode }) { return <>{children}</>; }
  NativeTabs.Trigger = Trigger;
  return { NativeTabs };
});
jest.mock('@mobile/features/products/presentation/draft-guard', () => ({ useProductDraft: () => ({ dirty: false, discard: jest.fn() }) }));
jest.mock('@mobile/features/orders/presentation/order-draft-guard', () => ({ useOrderDraft: () => ({ dirty: false, discard: jest.fn() }) }));
jest.mock('@mobile/features/users/presentation/access-provider', () => ({ useAccess: () => ({ state: { status: 'ready', permissions: mockPermissions } }) }));

test('the seller has no Settings tab', () => {
  mockPermissions = sellerPermissions;
  const view = render(<AppTabs />);
  for (const label of ['Inicio', 'Productos', 'Pedidos', 'WhatsApp']) expect(screen.getByText(label)).toBeTruthy();
  expect(screen.queryByText('Configuración')).toBeNull();
  mockPermissions = adminPermissions;
  view.rerender(<AppTabs />);
  expect(screen.getByText('Configuración')).toBeTruthy();
});

test('without orders.view the tabs are Inicio and Productos', () => {
  mockPermissions = warehouseKeeperPermissions;
  render(<AppTabs />);
  for (const label of ['Inicio', 'Productos']) expect(screen.getByText(label)).toBeTruthy();
  for (const label of ['Pedidos', 'WhatsApp', 'Configuración']) expect(screen.queryByText(label)).toBeNull();
});
