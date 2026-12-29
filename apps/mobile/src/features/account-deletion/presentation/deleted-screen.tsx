import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemedText } from '@mobile/components/themed-text';
import { Button } from '@mobile/components/ui/button';
import { useTheme } from '@mobile/hooks/use-theme';
import type { DeletionOutcome } from '@mobile/features/account-deletion/application/clear-device';

/** Shown while the phone is cleared, so nothing that uses what is being deleted is on screen. */
export function ClearingDeviceScreen() {
  const theme = useTheme();
  const { t } = useTranslation();
  return <SafeAreaView style={[styles.page, styles.content, { backgroundColor: theme.background }]}>
    <ThemedText accessibilityRole="progressbar">{t('deletionClearingPhone')}</ThemedText>
  </SafeAreaView>;
}

export function DeletedScreen({ outcome, onContinue }: Readonly<{ outcome: DeletionOutcome; onContinue: () => void }>) {
  const theme = useTheme();
  const { t } = useTranslation();
  return <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}><ScrollView contentContainerStyle={styles.content}>
    <ThemedText type="subtitle" accessibilityRole="header">
      {outcome.scope === 'company' ? t('deletionBusinessDeleted', { store: outcome.companyName ?? '' }) : t('deletionAccountDeleted')}
    </ThemedText>
    {outcome.remoteLogoutUnconfirmed ? <ThemedText accessibilityRole="alert">{t('whatsappRemoteLogoutUnconfirmed')}</ThemedText> : null}
    {outcome.cleared ? null : <ThemedText accessibilityRole="alert">{t('deletionPhoneNotCleared')}</ThemedText>}
    <Button onPress={onContinue}>{t('deletionBackToStart')}</Button>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
