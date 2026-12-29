import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemedText } from '@mobile/components/themed-text';
import { Button } from '@mobile/components/ui/button';
import { accountDeletion } from '@mobile/composition/account-deletion';
import { useTheme } from '@mobile/hooks/use-theme';
import { PrivacyPolicyButton } from './privacy-policy-button';

/** **Cuenta**: whose account it is, the policy and the way to delete it. */
export function AccountScreen({ name, onDelete, onBack }: Readonly<{ name: string; onDelete: () => void; onBack: () => void }>) {
  const theme = useTheme();
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  // The access does not carry the email; without connection the screen shows the name alone.
  useEffect(() => { void accountDeletion.preview().then((preview) => { if (preview.success) setEmail(preview.data.email); }); }, []);

  return <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}><ScrollView contentContainerStyle={styles.content}>
    <ThemedText type="title" accessibilityRole="header">{t('deletionAccount')}</ThemedText>
    <View>
      <ThemedText type="subtitle">{name}</ThemedText>
      {email ? <ThemedText themeColor="textSecondary">{email}</ThemedText> : null}
    </View>
    <PrivacyPolicyButton />
    <Button variant="destructive" onPress={onDelete}>{t('deletionDelete')}</Button>
    <Button variant="ghost" onPress={onBack}>{t('deletionBack')}</Button>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
