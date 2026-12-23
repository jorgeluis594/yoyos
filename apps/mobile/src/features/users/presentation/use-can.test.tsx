import { render, screen } from '@testing-library/react-native';
import SettingsStack from '@mobile/app/(tabs)/settings/_layout';
import { adminPermissions, sellerPermissions } from '@mobile/features/users/application/permissions.fixture';

let mockPermissions: readonly string[] = [];
jest.mock('expo-router', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { Redirect: ({ href }: { href: string }) => <MockText>{`to:${href}`}</MockText>, Stack: () => <MockText>Settings screens</MockText> };
});
jest.mock('@mobile/features/users/presentation/access-provider', () => ({ useAccess: () => ({ state: { status: 'ready', permissions: mockPermissions } }) }));

test('a settings route without permission goes to Inicio', () => {
  mockPermissions = adminPermissions;
  const view = render(<SettingsStack />);
  expect(screen.getByText('Settings screens')).toBeTruthy();
  mockPermissions = sellerPermissions;
  view.rerender(<SettingsStack />);
  expect(screen.getByText('to:/')).toBeTruthy();
});
