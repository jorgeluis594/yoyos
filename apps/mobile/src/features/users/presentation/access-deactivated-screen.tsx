import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ThemedText } from '@mobile/components/themed-text';
import { Button } from '@mobile/components/ui/button';
import { FieldError } from '@mobile/components/ui/field';
import { useTheme } from '@mobile/hooks/use-theme';
import { useAccess } from '@mobile/features/users/presentation/access-provider';
import { UnsentSales } from '@mobile/features/orders/presentation/unsent-sales';

/** A deactivated person sees no menu and no data of the business, except their own unsent sales. */
export function AccessDeactivatedScreen({ companyId, companyName }: Readonly<{ companyId: string; companyName: string }>) {
  const access = useAccess();
  const theme = useTheme();
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<'networkError' | 'operationError' | null>(null);

  const retry = async () => {
    setRetrying(true); setFailure(null);
    const result = await access.refresh();
    setRetrying(false); setAttempt(value => value + 1);
    if (!result.success) setFailure(result.error.code === 'NETWORK_ERROR' ? 'networkError' : 'operationError');
  };

  return <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}><ScrollView contentContainerStyle={styles.content}>
    <ThemedText type="subtitle" accessibilityRole="header">{t('accessDeactivatedTitle', { store: companyName })}</ThemedText>
    <ThemedText themeColor="textSecondary">{t('accessDeactivatedHint')}</ThemedText>
    <UnsentSales companyId={companyId} companyName={companyName} attempt={attempt} />
    {failure ? <FieldError>{t(failure)}</FieldError> : null}
    <Button disabled={retrying} onPress={() => void retry()}>{retrying ? t('accessDeactivatedRetrying') : t('accessDeactivatedRetry')}</Button>
    <Button variant="ghost" onPress={() => void access.signOut()}>{t('signOut')}</Button>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
