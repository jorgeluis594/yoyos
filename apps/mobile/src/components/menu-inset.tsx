import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-screens/experimental';

import { isConversationPath } from '@mobile/components/conversation-path';

/**
 * Leaves room for the menu under a tab that asks for it itself. The automatic room of the native tabs keeps the height of the menu when
 * it is hidden: a conversation opened from a notification, with the app closed, showed an empty strip under the text box.
 * Android only: on iOS the screens of the tab already leave that room themselves.
 */
export function MenuInset({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <SafeAreaView collapsable={false} style={{ flex: 1 }} edges={{ bottom: Platform.OS === 'android' && !isConversationPath(pathname) }}>{children}</SafeAreaView>;
}
