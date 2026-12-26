import { render } from '@testing-library/react-native';
import { Platform, Text } from 'react-native';
import { SafeAreaView } from 'react-native-screens/experimental';

import { MenuInset } from '@mobile/components/menu-inset';

let mockPathname = '/whatsapp/chats';
jest.mock('expo-router', () => ({ usePathname: () => mockPathname }));
jest.mock('react-native-screens/experimental', () => ({ SafeAreaView: jest.requireActual('react-native').View }));

afterEach(() => jest.restoreAllMocks());

test.each([['android', true], ['ios', false]] as const)('on %s the list leaves room for the menu: %s, and a conversation never does', (os, room) => {
  jest.replaceProperty(Platform, 'OS', os);
  mockPathname = '/whatsapp/chats';
  const view = render(<MenuInset><Text>chat</Text></MenuInset>);
  const edges = () => view.UNSAFE_getByType(SafeAreaView).props.edges;
  expect(edges()).toEqual({ bottom: room });
  mockPathname = '/whatsapp/chats/123456@lid';
  view.rerender(<MenuInset><Text>chat</Text></MenuInset>);
  expect(edges()).toEqual({ bottom: false });
});
