import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { AccountInvitationsResponse } from '@shared/contracts/invitations';
import { Button } from '@mobile/components/ui/button';
import { FieldError } from '@mobile/components/ui/field';
import { useToast } from '@mobile/components/ui/toast';
import { ThemedText } from '@mobile/components/themed-text';
import { useTheme } from '@mobile/hooks/use-theme';
import { invitations } from '@mobile/composition/invitations';
import { useAccess } from '@mobile/features/users/presentation/access-provider';
import { AccountOptions } from '@mobile/features/account-deletion/ui-composition';
import { accessMessage } from './access-message';
import tokens from '../../../../../../docs/design-tokens.json';

type Invitation = AccountInvitationsResponse['invitations'][number];
type Load = Readonly<{ status: 'checking' }> | Readonly<{ status: 'failed' }> | Readonly<{ status: 'read'; invitations: readonly Invitation[] }>;

/** What a verified account without a company sees first: its invitations, so it does not create a company by mistake. */
export function InvitationsScreen({ onCreateCompany }: { onCreateCompany: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const { state, refreshAfterChange, signOut } = useAccess();
  const [load, setLoad] = useState<Load>({ status: 'checking' });
  const [joining, setJoining] = useState<string | null>(null);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const createCompany = useRef(onCreateCompany);
  useEffect(() => { createCompany.current = onCreateCompany; });

  const check = useCallback(async () => {
    const result = await invitations.list();
    if (!result.success) { setLoad({ status: 'failed' }); return; }
    // Nothing to answer: today's company form.
    if (result.data.invitations.length === 0) { createCompany.current(); return; }
    setLoad({ status: 'read', invitations: result.data.invitations });
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the state changes after the read answers.
  useEffect(() => { void check(); }, [check]);

  const enter = async () => {
    const refreshed = await refreshAfterChange();
    if (!refreshed.success) setError(accessMessage(refreshed.error.code));
  };
  /** The invitation on screen was cancelled or expired: what is left is read again, without leaving for the form. */
  const unavailable = async () => {
    setError(t('invitationUnavailable'));
    const result = await invitations.list();
    if (result.success) setLoad({ status: 'read', invitations: result.data.invitations });
  };
  const alreadyInCompany = async () => {
    const result = await invitations.list();
    const store = result.success ? result.data.currentCompanyName : null;
    toast({ message: store ? t('invitationAlreadyInCompany', { store }) : t('invitationAlreadyInAnotherCompany'), tone: 'error' });
    await enter();
  };
  const join = async (companyId: string) => {
    if (submitting.current) return;
    submitting.current = true; setJoining(companyId); setError('');
    const result = await invitations.join(companyId);
    if (result.success) await enter();
    else if (result.error.code === 'INVITATION_UNAVAILABLE') await unavailable();
    else if (result.error.code === 'ALREADY_IN_COMPANY') await alreadyInCompany();
    else setError(accessMessage(result.error.code));
    submitting.current = false; setJoining(null);
  };

  const busy = joining !== null;
  const listed = load.status === 'read' ? load.invitations : [];
  const roles = {
    admin: { name: 'roleAdmin', description: 'roleAdminDescription' },
    seller: { name: 'roleSeller', description: 'roleSellerDescription' },
    warehouse_keeper: { name: 'roleWarehouseKeeper', description: 'roleWarehouseKeeperDescription' },
  } as const;
  const role = (invitation: Invitation) => ({ name: t(roles[invitation.role].name), description: t(roles[invitation.role].description) });

  const person = state.status === 'company_required' ? { userId: state.user.id, companyId: null } : null;

  return <AccountOptions person={person}>{(options) => <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}>
    <ScrollView contentContainerStyle={styles.content}>
      {load.status === 'checking' ? <ThemedText accessibilityRole="progressbar">{t('invitationsChecking')}</ThemedText> : null}
      {load.status === 'failed' ? <>
        <ThemedText accessibilityRole="alert">{t('invitationsCheckFailed')}</ThemedText>
        <Button onPress={() => { setLoad({ status: 'checking' }); void check(); }}>{t('invitationsRetry')}</Button>
      </> : null}
      {listed.map((invitation) => <View key={invitation.companyId} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <ThemedText type="subtitle" accessibilityRole="header">{t('invitationTitle', { store: invitation.companyName, role: role(invitation).name })}</ThemedText>
        <ThemedText themeColor="textSecondary">{role(invitation).description}</ThemedText>
        <Button loading={joining === invitation.companyId} disabled={busy} onPress={() => void join(invitation.companyId)}
          accessibilityLabel={listed.length > 1 ? t('invitationJoinStore', { store: invitation.companyName }) : undefined}>{t('invitationJoin')}</Button>
      </View>)}
      {error ? <FieldError>{error}</FieldError> : null}
      {load.status === 'read' ? <Button variant="secondary" disabled={busy} onPress={onCreateCompany}>{t('invitationCreateOwn')}</Button> : null}
      <Button variant="ghost" disabled={busy} onPress={() => void signOut()}>{t('signOut')}</Button>
      {options}
    </ScrollView>
  </SafeAreaView>}</AccountOptions>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, padding: tokens.spacing['6'], paddingTop: 48, gap: tokens.spacing['4'], maxWidth: 560, width: '100%', alignSelf: 'center' },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing['4'], gap: tokens.spacing['3'] },
});
