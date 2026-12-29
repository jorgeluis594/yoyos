import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useToast } from '@mobile/components/ui/toast';
import type { AccessRefusalCode } from '@/shared/application/transport-error';
import type { CompanyDraft } from '@mobile/features/companies';
import type { AccessError, AccountError, CompleteCompanyError, RegisterInput, RegistrationAccepted, RegistrationError, SignInError, SignInInput, StorageError, UserAccess } from '@mobile/features/users';
import type { Result } from '@shared/result';
import type { DeletionOutcome } from '@mobile/features/account-deletion/application/clear-device';
import type { DeletionMarker } from '@mobile/features/account-deletion/domain/deletion-marker';

type AccessState = { status: 'checking' | 'signed_out' } | { status: 'check_email'; email: string } | UserAccess | { status: 'unavailable'; error: AccessError | StorageError }
  // Both unmount the ready tree: nothing of it uses what is being deleted.
  | { status: 'clearing_device' }
  | { status: 'account_deleted'; outcome: DeletionOutcome };
type Operations = Readonly<{
  restoreSession: () => Promise<Result<UserAccess | null, AccessError>>;
  signIn: (input: SignInInput) => Promise<Result<UserAccess, SignInError>>;
  register: (input: RegisterInput) => Promise<Result<RegistrationAccepted, RegistrationError>>;
  requestVerification: (email: string) => Promise<Result<void, AccountError>>;
  requestPasswordReset: (email: string) => Promise<Result<void, AccountError>>;
  completeCompany: (input: CompanyDraft) => Promise<Result<Extract<UserAccess, { status: 'ready' }>, CompleteCompanyError>>;
  signOut: (clearPrivateState: () => void) => Promise<Result<unknown, StorageError>>;
  refreshAccess?: () => Promise<Result<UserAccess, AccessError>>;
  subscribeAccessRefused?: (listener: (code: AccessRefusalCode) => void) => () => void;
  /** Awaited before the deactivated screen is shown, and again before each later look at the access while it stays. */
  onDeactivated?: (companyId: string) => Promise<void>;
  /** Finishes a deletion left pending, before the session is restored; null when there was none. */
  settleDeletionAtStart?: (onClearing: () => void) => Promise<DeletionOutcome | null>;
  /** Clears the phone of an account that core says was deleted. Null, without calling `onClearing`, when it refuses. */
  clearDeletedAccount?: (marker: DeletionMarker, onClearing: () => Promise<void>) => Promise<DeletionOutcome | null>;
}>;

type AccessContextValue = Readonly<{
  state: AccessState;
  companyDraft: CompanyDraft | null;
  restore: () => Promise<void>;
  /** Asks for the access again without leaving the current screen. A failure keeps what is shown and is returned. */
  refresh: () => Promise<Result<void, AccessError>>;
  /** Reads the access after this app changed it: an answer still on its way describes the access from before. */
  refreshAfterChange: () => Promise<Result<void, AccessError>>;
  signIn: (input: SignInInput) => ReturnType<Operations['signIn']>;
  register: (input: RegisterInput) => ReturnType<Operations['register']>;
  requestVerification: (email: string) => ReturnType<Operations['requestVerification']>;
  requestPasswordReset: (email: string) => ReturnType<Operations['requestPasswordReset']>;
  completeCompany: (input: CompanyDraft) => ReturnType<Operations['completeCompany']>;
  signOut: () => ReturnType<Operations['signOut']>;
  /** Core confirmed the deletion: shows the progress, clears the phone and then the confirmation. */
  clearDeletedAccount: (marker: DeletionMarker) => Promise<void>;
  /** Leaves the confirmation. */
  leaveDeletion: () => void;
}>;

const AccessContext = createContext<AccessContextValue | null>(null);

export function AccessProvider({ operations, children }: { operations: Operations; children: ReactNode }) {
  const [state, setState] = useState<AccessState>({ status: 'checking' });
  const [companyDraft, setCompanyDraft] = useState<CompanyDraft | null>(null);
  const generation = useRef(0);
  const current = useRef<AccessState>(state);
  const refreshing = useRef<Promise<Result<void, AccessError>> | null>(null);
  const toast = useToast();
  const { t } = useTranslation();
  const show = (next: AccessState) => { current.current = next; setState(next); };

  /** A failure to prepare the deactivated screen is not a reason to keep the person out of it: it is retried later. */
  const prepareDeactivated = async (companyId: string) => {
    try { await operations.onDeactivated?.(companyId); }
    catch { console.error('Unable to prepare the deactivated access'); }
  };
  /** Shows an access that was just read, unless a newer operation started meanwhile. */
  const apply = async (ticket: number, next: AccessState) => {
    if (next.status === 'deactivated') await prepareDeactivated(next.company.id);
    if (ticket === generation.current) show(next);
  };
  const applyRestored = (ticket: number, result: Awaited<ReturnType<Operations['restoreSession']>>) =>
    apply(ticket, result.success ? result.data ?? { status: 'signed_out' } : { status: 'unavailable', error: result.error });

  const restore = async () => {
    const ticket = ++generation.current;
    show({ status: 'checking' });
    const result = await operations.restoreSession();
    if (ticket === generation.current) await applyRestored(ticket, result);
  };
  useEffect(() => {
    const currentGeneration = generation;
    const ticket = ++currentGeneration.current;
    const restoreSaved = () => operations.restoreSession().then((result) => {
      if (ticket === currentGeneration.current) return applyRestored(ticket, result);
    });
    const { settleDeletionAtStart } = operations;
    if (!settleDeletionAtStart) void restoreSaved();
    else void settleDeletionAtStart(() => { if (ticket === currentGeneration.current) show({ status: 'clearing_device' }); }).then((outcome) => {
      if (ticket !== currentGeneration.current) return;
      return outcome ? show({ status: 'account_deleted', outcome }) : restoreSaved();
    });
    return () => { if (currentGeneration.current === ticket) currentGeneration.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per composition: the helpers only read refs and `operations`
  }, [operations]);

  const readAgain = async (): Promise<Result<void, AccessError>> => {
    const before = current.current;
    // Only a signed-in person with a verified account has an access that another person can change.
    if (!operations.refreshAccess || before.status !== 'ready' && before.status !== 'deactivated' && before.status !== 'company_required') return { success: true, data: undefined };
    const ticket = generation.current;
    if (before.status === 'deactivated') await prepareDeactivated(before.company.id);
    const result = await operations.refreshAccess();
    if (ticket !== generation.current) return { success: true, data: undefined };
    if (!result.success) {
      if (result.error.code === 'UNAUTHENTICATED') await restore();
      return result;
    }
    if (JSON.stringify(result.data) !== JSON.stringify(current.current)) await apply(ticket, result.data);
    return { success: true, data: undefined };
  };
  const refresh: AccessContextValue['refresh'] = () => {
    if (refreshing.current) return refreshing.current;
    // A newer read may have taken the place of this one by the time it ends: that one stays.
    const read: Promise<Result<void, AccessError>> = readAgain().finally(() => { if (refreshing.current === read) refreshing.current = null; });
    return refreshing.current = read;
  };
  const refreshAfterChange: AccessContextValue['refreshAfterChange'] = () => {
    generation.current++;
    refreshing.current = null;
    return refresh();
  };
  const refused = (code: AccessRefusalCode) => {
    if (code === 'PERMISSION_DENIED') toast({ message: t('actionNotAllowedByRole'), tone: 'error' });
    void refresh();
  };
  const latest = useRef({ refresh, refused });
  useEffect(() => { latest.current = { refresh, refused }; });
  useEffect(() => {
    const appState = AppState.addEventListener('change', (next) => { if (next === 'active') void latest.current.refresh(); });
    const unsubscribe = operations.subscribeAccessRefused?.((code) => latest.current.refused(code));
    return () => { appState.remove(); unsubscribe?.(); };
  }, [operations]);

  // An effect runs after the cleanups of the tree it replaced: by then nothing of the ready tree is left.
  const unmounted = useRef<(() => void) | null>(null);
  /** The latest sign-in, whose ticket a clean-up starting meanwhile moves forward. */
  const signingIn = useRef<{ ticket: number } | null>(null);
  useEffect(() => {
    // Any state but the ready tree will do: a sign-out ending in the same render can replace the progress screen.
    if (state.status === 'ready') return;
    unmounted.current?.();
    unmounted.current = null;
  }, [state]);
  const clearDeletedAccount: AccessContextValue['clearDeletedAccount'] = async (deleted) => {
    let accepted = false;
    const outcome = await operations.clearDeletedAccount?.(deleted, () => new Promise<void>((resolve) => {
      accepted = true;
      // A sign-in waits for the clean-up, so it is newer than what is being deleted and its answer still counts.
      const waiting = signingIn.current?.ticket === generation.current ? signingIn.current : null;
      generation.current++;
      if (waiting) waiting.ticket = generation.current;
      refreshing.current = null;
      setCompanyDraft(null);
      unmounted.current = resolve;
      show({ status: 'clearing_device' });
    }));
    // Refused: whoever is signed in keeps their screens. Not `refreshAfterChange`, which would cancel a sign-in in progress.
    if (!accepted) await refresh();
    // Whoever signed in meanwhile stays in the app: the confirmation is not put over their session.
    else if (!['ready', 'deactivated', 'company_required'].includes(current.current.status)) show(outcome ? { status: 'account_deleted', outcome } : { status: 'signed_out' });
  };
  const leaveDeletion = () => show({ status: 'signed_out' });

  const signIn: AccessContextValue['signIn'] = async (input) => {
    const attempt = { ticket: ++generation.current };
    signingIn.current = attempt;
    const result = await operations.signIn(input);
    if (attempt.ticket === generation.current) {
      if (result.success) { setCompanyDraft(null); await apply(attempt.ticket, result.data); }
      else if (result.error.step === 'access') void restore();
    }
    return result;
  };
  const register: AccessContextValue['register'] = async (input) => {
    const ticket = ++generation.current;
    const result = await operations.register(input);
    if (ticket === generation.current) {
      if (result.success) { setCompanyDraft(null); show({ status: 'check_email', email: input.email }); }
    }
    return result;
  };
  const requestVerification: AccessContextValue['requestVerification'] = (email) => operations.requestVerification(email);
  const requestPasswordReset: AccessContextValue['requestPasswordReset'] = (email) => operations.requestPasswordReset(email);
  const completeCompany: AccessContextValue['completeCompany'] = async (input) => {
    const ticket = ++generation.current;
    const result = await operations.completeCompany(input);
    if (ticket === generation.current && result.success) {
      // A look at the access that started meanwhile may still answer «no company»: it must not replace this one.
      generation.current++;
      setCompanyDraft(null);
      show(result.data);
    }
    return result;
  };
  const signOut: AccessContextValue['signOut'] = async () => {
    generation.current++;
    setCompanyDraft(null);
    show({ status: 'checking' });
    const result = await operations.signOut(() => { setCompanyDraft(null); show({ status: 'checking' }); });
    show(result.success ? { status: 'signed_out' } : { status: 'unavailable', error: result.error });
    return result;
  };
  return <AccessContext.Provider value={{ state, companyDraft, restore, refresh, refreshAfterChange, signIn, register, requestVerification, requestPasswordReset, completeCompany, signOut, clearDeletedAccount, leaveDeletion }}>{children}</AccessContext.Provider>;
}

export function useAccess() {
  const value = useContext(AccessContext);
  if (!value) throw new Error('AccessProvider is required');
  return value;
}
