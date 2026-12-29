import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { DeletionPreview } from '@shared/contracts/account-deletion';
import { privacyEmail } from '@shared/privacy-contact';
import { ThemedText } from '@mobile/components/themed-text';
import { Button } from '@mobile/components/ui/button';
import { Field, FieldError, FieldLabel } from '@mobile/components/ui/field';
import { Input } from '@mobile/components/ui/input';
import { accountDeletion } from '@mobile/composition/account-deletion';
import type { DeletionAttempt, RefusalReason } from '@mobile/features/account-deletion/domain/deletion-attempt';
import { accessMessage, useAccess } from '@mobile/features/users/session-composition';
import { useTheme } from '@mobile/hooks/use-theme';

/** Whose account it is; `companyId` is null without a business. */
export type DeletingPerson = Readonly<{ userId: string; companyId: string | null; deactivated?: boolean }>;

type Load =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'failed' }>
  | Readonly<{ status: 'read'; preview: DeletionPreview; unsent: boolean }>;

const refusalKeys = {
  offline: 'deletionOffline', password: 'deletionWrongPassword', too_many: 'deletionTooManyAttempts',
  scope_changed: 'deletionTeamChanged', email_unverified: 'emailNotVerified', other: 'operationError',
} as const satisfies Record<RefusalReason, string>;

export function DeleteAccountScreen({ person, onClose, closesOnBack = false }: Readonly<{
  person: DeletingPerson;
  onClose: () => void;
  /** Where the screen is not a route, so Android's back would leave the app. */
  closesOnBack?: boolean;
}>) {
  const { userId, companyId, deactivated = false } = person;
  const access = useAccess();
  const theme = useTheme();
  const { t } = useTranslation();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState<DeletionAttempt>({ status: 'idle' });
  const [password, setPassword] = useState('');
  const [checking, setChecking] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [recovery, setRecovery] = useState<Readonly<{ sent: boolean; message: string }> | null>(null);
  const working = useRef(false);
  const latest = useRef(access);
  useEffect(() => { latest.current = access; });

  const read = useCallback(async () => {
    const preview = await accountDeletion.preview();
    if (!preview.success) {
      // Nobody confirmed anything here: reading the access again ends at the sign-in screen, and nothing is cleared.
      if (preview.error.code === 'ACCOUNT_ENDED') await latest.current.refresh();
      setLoad({ status: 'failed' });
      return;
    }
    const unsent = companyId !== null && await accountDeletion.hasUnsent(companyId, deactivated);
    setLoad({ status: 'read', preview: preview.data, unsent });
  }, [companyId, deactivated]);

  useEffect(() => {
    // A deletion already sent keeps the confirmation blocked, also after leaving the screen.
    void accountDeletion.pending(userId).then((marker) => marker ? setAttempt({ status: 'in_doubt', marker }) : read());
  }, [userId, read]);

  const sending = attempt.status === 'sending';
  useEffect(() => {
    if (!closesOnBack) return;
    // While it is being sent the press is kept, so neither the screen nor the app is left.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { if (!sending) onClose(); return true; });
    return () => subscription.remove();
  }, [closesOnBack, sending, onClose]);

  const reload = () => { setLoad({ status: 'loading' }); void read(); };
  const follow = async (next: DeletionAttempt) => {
    if (next.status === 'deleted') {
      await latest.current.clearDeletedAccount(next.marker);
      // Still on screen only when the phone was not cleared: **Comprobar** tries again.
      setAttempt({ status: 'in_doubt', marker: next.marker });
      return;
    }
    setAttempt(next);
    if (next.status === 'refused' && next.reason === 'scope_changed') reload();
  };
  const send = async (preview: DeletionPreview) => {
    if (working.current || !password) return;
    working.current = true; setRecovery(null); setAttempt({ status: 'sending' });
    await follow(await accountDeletion.send({
      password, userId, companyId, scope: preview.scope, companyName: preview.scope === 'account' ? null : preview.companyName,
    }));
    working.current = false;
  };
  const check = async (marker: Extract<DeletionAttempt, { status: 'in_doubt' }>['marker']) => {
    if (working.current) return;
    working.current = true; setChecking(true); setUnreachable(false);
    const next = await accountDeletion.check(marker);
    if (next.status === 'in_doubt') setUnreachable(!await accountDeletion.isOnline());
    if (next.status === 'idle') reload();
    await follow(next);
    working.current = false; setChecking(false);
  };
  const recover = async (email: string) => {
    setRecovery(null);
    const result = await access.requestPasswordReset(email);
    setRecovery(result.success ? { sent: true, message: t('resetSent') } : { sent: false, message: accessMessage(result.error.code) });
  };

  const paragraphs = (preview: DeletionPreview, unsent: boolean) => {
    const lines: string[] = [];
    if (preview.scope === 'account') lines.push(t('deletionAccountText'));
    else {
      const store = preview.companyName;
      if (preview.scope === 'membership') {
        lines.push(t('deletionMembershipText', { store }));
        if (preview.otherAdministrator) lines.push(t('deletionOtherAdministrator', { store }));
        if (preview.attendsChats) lines.push(t('deletionAttendsChats'));
        if (preview.readsPayments) lines.push(t('deletionReadsPayments'));
        if (preview.assistants) lines.push(t('deletionAssistants'));
      } else {
        lines.push(t('deletionBusinessText', { store }), t('deletionBusinessTerm'));
        if (preview.otherPeople) lines.push(t('deletionOtherPeople'));
        if (preview.taxDocuments.any) lines.push(t('deletionTaxDocuments'));
        if (preview.taxDocuments.unconfirmed > 0) lines.push(t('deletionUnconfirmed', { count: preview.taxDocuments.unconfirmed }), t('deletionContact', { email: privacyEmail }));
      }
    }
    if (unsent) lines.push(t(deactivated ? 'deletionUnsentDeactivated' : 'deletionUnsent'));
    return lines;
  };

  const content = () => {
    if (attempt.status === 'in_doubt') return <>
      <ThemedText accessibilityRole="alert">{t('deletionInDoubt')}</ThemedText>
      {unreachable ? <FieldError>{t('networkError')}</FieldError> : null}
      <Button loading={checking} onPress={() => void check(attempt.marker)}>{t('deletionCheck')}</Button>
    </>;
    if (load.status === 'loading') return <ThemedText accessibilityRole="progressbar">{t('deletionLoading')}</ThemedText>;
    if (load.status === 'failed') return <>
      <ThemedText accessibilityRole="alert">{t('deletionLoadFailed')}</ThemedText>
      <Button onPress={reload}>{t('retry')}</Button>
      <Button variant="secondary" onPress={onClose}>{t('deletionKeep')}</Button>
    </>;
    const { preview, unsent } = load;
    return <>
      <ThemedText themeColor="textSecondary">{t('deletionSignedInAs', { email: preview.email })}</ThemedText>
      {attempt.status === 'refused' && attempt.reason === 'scope_changed' ? <ThemedText accessibilityRole="alert">{t(refusalKeys.scope_changed)}</ThemedText> : null}
      {paragraphs(preview, unsent).map((line) => <ThemedText key={line}>{line}</ThemedText>)}
      <Field required disabled={sending} invalid={attempt.status === 'refused' && attempt.reason === 'password'}>
        <FieldLabel>{t('deletionPassword')}</FieldLabel>
        <Input value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="password" />
        {attempt.status === 'refused' && attempt.reason === 'password' ? <FieldError>{t(refusalKeys.password)}</FieldError> : null}
      </Field>
      <Button variant="ghost" disabled={sending} onPress={() => void recover(preview.email)}>{t('deletionForgotPassword')}</Button>
      {recovery?.sent ? <ThemedText>{recovery.message}</ThemedText> : recovery ? <FieldError>{recovery.message}</FieldError> : null}
      {attempt.status === 'refused' && attempt.reason !== 'password' && attempt.reason !== 'scope_changed' ? <FieldError>{t(refusalKeys[attempt.reason])}</FieldError> : null}
      <Button variant="destructive" busy={sending} disabled={sending || !password} onPress={() => void send(preview)}>
        {sending ? t('deletionSending') : t(preview.scope === 'company' ? 'deletionDeleteBusiness' : 'deletionDelete')}
      </Button>
      <Button variant="secondary" disabled={sending} onPress={onClose}>{t('deletionKeep')}</Button>
    </>;
  };

  return <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <ThemedText type="subtitle" accessibilityRole="header">{t('deletionDelete')}</ThemedText>
        {content()}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 16, maxWidth: 560, width: '100%', alignSelf: 'center' },
});
