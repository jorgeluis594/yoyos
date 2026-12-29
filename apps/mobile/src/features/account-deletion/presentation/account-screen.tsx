import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemedText } from '@mobile/components/themed-text';
import { Button } from '@mobile/components/ui/button';
import { useTheme } from '@mobile/hooks/use-theme';
import { AccountDeletionRequestButton, PrivacyPolicyButton } from './account-links';

/** **Cuenta**: whose account it is, the policy and how to ask for its deletion. */
export function AccountScreen({ name, onBack }: Readonly<{ name: string; onBack: () => void }>) {
  const theme = useTheme();
  const { t } = useTranslation();
  return <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}><ScrollView contentContainerStyle={styles.content}>
    <ThemedText type="title" accessibilityRole="header">{t('deletionAccount')}</ThemedText>
    <ThemedText type="subtitle">{name}</ThemedText>
    <PrivacyPolicyButton />
    <AccountDeletionRequestButton />
    <Button variant="ghost" onPress={onBack}>{t('deletionBack')}</Button>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
