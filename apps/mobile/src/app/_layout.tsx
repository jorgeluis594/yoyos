import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Platform, StatusBar, useColorScheme } from 'react-native';
import { useEffect } from 'react';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AccessProvider } from '@/features/users/presentation/access-provider';
import { DispatchPrintProvider } from '@mobile/features/orders/presentation/dispatch-print-provider';
import { PrintProvider } from '@mobile/features/printing/presentation/print-provider';
import { ProductDraftProvider } from '@/features/products/presentation/draft-guard';
import { OrderDraftProvider } from '@mobile/features/orders/presentation/order-draft-guard';
import { PendingOrderSyncProvider } from '@mobile/features/orders/presentation/pending-order-sync-provider';
import { LeaveGuardProvider } from '@mobile/components/leave-guard';
import { ToastProvider } from '@mobile/components/ui/toast';
import { findChatOfMessage } from '@mobile/composition/chat-of-message';
import { ChatOfMessageProvider } from '@mobile/features/orders/presentation/chat-of-message';
import { AccessGate } from '@/composition/access-gate';
import { appUpdates } from '@mobile/features/app-updates/composition';
import { tickets } from '@mobile/features/tickets/composition';
import { UpdateOnOpen } from '@mobile/features/app-updates/presentation/update-on-open';
import * as auth from '@/composition/auth';
import { installForegroundNoticeHandler, notices } from '@/composition/notifications';
import i18n, { languageForLocale } from '@mobile/i18n';
import { openWhatsAppDatabase } from '@mobile/features/whatsapp/infrastructure/local-database';

import '../global.css';

SplashScreen.preventAutoHideAsync();
installForegroundNoticeHandler();

export default function RootLayout() {
  return <UpdateOnOpen updates={appUpdates} hasUnhandledNotice={notices.hasUnhandledResponse}><TabLayout /></UpdateOnOpen>;
}

function TabLayout() {
  useEffect(() => {
    tickets.clear();
    if (Platform.OS === 'web') void i18n.changeLanguage(languageForLocale(Intl.DateTimeFormat().resolvedOptions().locale));
    else void openWhatsAppDatabase().catch(() => console.error('WhatsApp database initialization failed'));
  }, []);
  const colorScheme = useColorScheme();
  const [fontsLoaded, fontError] = useFonts({
    Inter: require('@/assets/fonts/InterVariable.ttf'),
    // Static cuts extracted from the same OFL font (opsz=14, wght=500/600/700).
    'Inter-Medium': require('@/assets/fonts/Inter-Medium.ttf'),
    'Inter-SemiBold': require('@/assets/fonts/Inter-SemiBold.ttf'),
    'Inter-Bold': require('@/assets/fonts/Inter-Bold.ttf'),
  });
  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) return null;
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* Dark icons on the light theme, light icons on the dark one: the system default is not set by the app theme. */}
      <StatusBar barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'} />
      <AnimatedSplashOverlay />
      <ToastProvider><ChatOfMessageProvider value={findChatOfMessage}><ProductDraftProvider><OrderDraftProvider><LeaveGuardProvider><AccessProvider operations={auth}><PrintProvider><DispatchPrintProvider><PendingOrderSyncProvider><AccessGate /></PendingOrderSyncProvider></DispatchPrintProvider></PrintProvider></AccessProvider></LeaveGuardProvider></OrderDraftProvider></ProductDraftProvider></ChatOfMessageProvider></ToastProvider>
    </ThemeProvider>
  );
}
