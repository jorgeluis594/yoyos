import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { ok } from '@shared/functional';
import type { DeletionOutcome } from '@mobile/features/account-deletion/application/clear-device';
import type { DeletionMarker } from '@mobile/features/account-deletion/domain/deletion-marker';
import type { UserAccess } from '@mobile/features/users/application/user-access';
import { AccessProvider, useAccess } from '@mobile/features/users/presentation/access-provider';
import '@mobile/i18n';

jest.mock('@mobile/components/ui/toast', () => ({ useToast: () => () => undefined }));

const ready: UserAccess = { status: 'ready', user: { id: 'u1', name: 'Ana', companyId: 'c1' }, company: { id: 'c1', name: 'Kira Store', country: 'PE' }, permissions: [], features: [] };
const marker: DeletionMarker = { userId: 'u1', companyId: 'c1', scope: 'membership', companyName: 'Kira Store', state: 'deleted' };
const outcome: DeletionOutcome = { scope: 'membership', companyName: 'Kira Store', cleared: true, remoteLogoutUnconfirmed: false };

function deferred() {
  let resolve!: () => void;
  return { promise: new Promise<void>((done) => { resolve = done; }), resolve };
}

let access: ReturnType<typeof useAccess>;
function Probe() {
  const value = useAccess();
  // eslint-disable-next-line react-hooks/globals -- the test drives the provider from outside.
  access = value;
  return <Text>{value.state.status}</Text>;
}

/** The clean-up reads the marker (`reading`) before it asks for the screens to go, and then takes until `clearing`. */
function mount(reading: Promise<void> = Promise.resolve(), clearing: Promise<void> = Promise.resolve()) {
  const signedIn = deferred();
  const finished = jest.fn();
  const operations = {
    restoreSession: async () => ok(ready),
    signIn: async () => { await signedIn.promise; return ok(ready); },
    register: jest.fn(), requestVerification: jest.fn(), requestPasswordReset: jest.fn(), completeCompany: jest.fn(),
    signOut: async () => ok(undefined),
    clearDeletedAccount: async (_: DeletionMarker, onClearing: () => Promise<void>) => {
      await reading;
      await onClearing();
      await clearing;
      finished();
      return outcome;
    },
  };
  render(<AccessProvider operations={operations}><Probe /></AccessProvider>);
  return { signedIn, finished };
}

const input = { email: 'ana@example.com', password: 'password' };

test('a sign-out that ends in the same render does not leave the clean-up waiting', async () => {
  const { finished } = mount();
  await screen.findByText('ready');
  await act(async () => {
    void access.clearDeletedAccount(marker);
    // Resolved before the progress screen is drawn.
    await Promise.resolve();
    void access.signOut();
  });
  expect(finished).toHaveBeenCalledTimes(1);
});

test.each(['before', 'after'] as const)('a sign-in answered %s the clean-up ends stays in the app', async (order) => {
  const reading = deferred();
  const clearing = deferred();
  const { signedIn } = mount(reading.promise, clearing.promise);
  await screen.findByText('ready');
  let cleared!: Promise<void>;
  // The sign-in starts before the screens go, and waits for the clean-up.
  await act(async () => { cleared = access.clearDeletedAccount(marker); void access.signIn(input); });
  await act(async () => { reading.resolve(); });
  if (order === 'before') await act(async () => { signedIn.resolve(); });
  await act(async () => { clearing.resolve(); await cleared; });
  if (order === 'after') await act(async () => { signedIn.resolve(); });
  expect(screen.getByText('ready')).toBeTruthy();
});
