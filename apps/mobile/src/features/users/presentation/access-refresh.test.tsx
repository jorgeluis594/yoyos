import { AppState, Text, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { err, ok } from '@shared/functional';
import { AccessProvider, useAccess } from '@/features/users/presentation/access-provider';
import { ToastProvider } from '@mobile/components/ui/toast';
import { AccessGate } from '@/composition/access-gate';
import { createAuthOperations } from '@/composition/create-auth-operations';

jest.mock('@mobile/composition/whatsapp-runtime', () => ({ getWhatsAppRuntime: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@mobile/composition/notifications', () => ({
  loadCatalogReadiness: jest.fn(async () => ({ success: true, data: 'ready' })),
  noticeInbox: {},
  resolveNoticeTarget: jest.fn(),
  notices: {
    setSession: jest.fn(), flushPending: jest.fn(async () => false), sync: jest.fn(async () => 'skipped'), permission: jest.fn(async () => 'granted'),
    onTokenChange: jest.fn(() => () => undefined), enable: jest.fn(), promptOnConnected: jest.fn(),
  },
}));
jest.mock('@mobile/features/notifications/presentation/notice-responses', () => ({ NoticeResponseCapture: () => null }));
jest.mock('@mobile/composition/notice-opener', () => ({ NoticeOpener: () => null }));
jest.mock('@mobile/composition/invitations', () => ({ invitations: { list: jest.fn(async () => ({ success: true, data: { email: 'a@example.com', currentCompanyName: null, invitations: [] } })), join: jest.fn() } }));

const mockMounted = jest.fn();
jest.mock('@mobile/components/root-stack', () => {
  const { useEffect: mockUseEffect } = jest.requireActual('react');
  const { Text: MockText } = jest.requireActual('react-native');
  return function RootStack() {
    mockUseEffect(() => { mockMounted(); }, []);
    return <MockText>Private tabs</MockText>;
  };
});

const company = { id: 'c', name: 'Kira Store', country: 'PE' as const };
const user = { id: 'u', name: 'Ana', companyId: 'c' };
const ready = { status: 'ready' as const, user, company, permissions: ['orders.view'], features: [] as string[] };
const deactivated = { status: 'deactivated' as const, user, company };

// Other providers listen to the app state too: the app returns to all of them.
let listeners: ((state: AppStateStatus) => void)[] = [];
const returnToApp = () => listeners.forEach((listener) => listener('active'));
beforeEach(() => {
  mockMounted.mockClear();
  listeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => { listeners = listeners.filter((known) => known !== listener); } } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => { jest.restoreAllMocks(); });

const operations = () => ({
  restoreSession: jest.fn(async () => ok(ready)),
  signIn: jest.fn(async () => ok(ready)),
  register: jest.fn(async () => ok({ status: 'accepted' as const })),
  requestVerification: jest.fn(async () => ok(undefined)),
  requestPasswordReset: jest.fn(async () => ok(undefined)),
  completeCompany: jest.fn(async () => ok(ready)),
  signOut: jest.fn(async () => ok({ remoteRevocation: 'unconfirmed' as const })),
  refreshAccess: jest.fn(),
  onDeactivated: jest.fn(async () => undefined),
});

async function open(ops: ReturnType<typeof operations>) {
  render(<AccessProvider operations={ops}><AccessGate /></AccessProvider>);
  await screen.findByText('Private tabs');
}

test('returning to the app takes the new access without unmounting it', async () => {
  const ops = operations();
  ops.refreshAccess.mockResolvedValue(ok({ ...ready, permissions: ['orders.view', 'team.manage'] }));
  await open(ops);
  await act(async () => returnToApp());
  expect(ops.refreshAccess).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Private tabs')).toBeTruthy();
  expect(mockMounted).toHaveBeenCalledTimes(1);
});

test('a failed refresh keeps the current screen', async () => {
  const ops = operations();
  ops.refreshAccess.mockResolvedValue(err({ code: 'SERVICE_UNAVAILABLE', message: 'down' }));
  await open(ops);
  await act(async () => returnToApp());
  expect(screen.getByText('Private tabs')).toBeTruthy();
  expect(mockMounted).toHaveBeenCalledTimes(1);
});

test('a refresh without a session goes to sign in', async () => {
  const ops = operations();
  ops.refreshAccess.mockResolvedValue(err({ code: 'UNAUTHENTICATED', message: 'expired' }));
  await open(ops);
  ops.restoreSession.mockResolvedValue(ok(null as never));
  await act(async () => returnToApp());
  expect(screen.queryByText('Private tabs')).toBeNull();
  expect(screen.getByText('Iniciar sesión')).toBeTruthy();
});

test('an ACCESS_DEACTIVATED answer shows the deactivated screen', async () => {
  const companyId = '123e4567-e89b-42d3-a456-426614174000';
  let active = true;
  const fetcher: typeof fetch = async (input) => {
    if (String(input).endsWith('/api/me')) return Response.json(active
      ? { status: 'ready', user: { ...user, companyId }, company: { ...company, id: companyId }, permissions: [], features: [] }
      : { status: 'deactivated', user: { ...user, companyId }, company: { ...company, id: companyId } });
    return Response.json({ code: 'ACCESS_DEACTIVATED', error: 'Access deactivated' }, { status: 403 });
  };
  const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, '')}.sig`;
  const auth = createAuthOperations({
    signUp: async () => ({ data: null, error: null }), signIn: async () => ({ data: null, error: null }),
    sendVerificationEmail: async () => ({ data: null, error: null }), requestPasswordReset: async () => ({ data: null, error: null }),
    getSession: async () => ({ data: { user: { id: 'u', email: 'ana@example.com' }, session: { id: 's', expiresAt: '2100-01-01T00:00:00.000Z' } }, error: null }),
    token: async () => ({ data: { token: jwt }, error: null }), signOut: async () => ({ data: { success: true }, error: null }),
  }, { getItemAsync: async () => null, setItemAsync: async () => undefined, deleteItemAsync: async () => undefined }, fetcher);
  const onDeactivated = jest.fn(async () => undefined);
  render(<AccessProvider operations={{ ...auth, onDeactivated }}><AccessGate /></AccessProvider>);
  await screen.findByText('Private tabs');
  active = false;
  await act(async () => { await auth.request('/api/orders'); });
  await screen.findByText('Tu acceso a Kira Store está desactivado');
  expect(screen.queryByText('Private tabs')).toBeNull();
  expect(onDeactivated).toHaveBeenCalledWith(companyId);
});

test('retrying without connection says so and stays', async () => {
  const ops = operations();
  ops.refreshAccess.mockResolvedValue(err({ code: 'NETWORK_ERROR', message: 'offline' }));
  render(<AccessProvider operations={{ ...ops, restoreSession: async () => ok(deactivated) }}><AccessGate /></AccessProvider>);
  const retry = await screen.findByText('Volver a intentar');
  await act(async () => { fireEvent.press(retry); });
  expect(screen.getByText('Sin conexión. Comprueba tu red y vuelve a intentar.')).toBeTruthy();
  expect(screen.getByText('Tu acceso a Kira Store está desactivado')).toBeTruthy();
  expect(ops.onDeactivated).toHaveBeenCalledTimes(2);
});

test('a refused action shows the role notice and takes the new access', async () => {
  const ops = operations();
  let refuse: (code: 'PERMISSION_DENIED') => void = () => undefined;
  ops.refreshAccess.mockResolvedValue(ok({ ...ready, permissions: [] }));
  render(<ToastProvider><AccessProvider operations={{ ...ops, subscribeAccessRefused: (listener) => { refuse = listener; return () => undefined; } }}><AccessGate /></AccessProvider></ToastProvider>);
  await screen.findByText('Private tabs');
  await act(async () => refuse('PERMISSION_DENIED'));
  expect(screen.getByText('Tu rol ya no permite esta acción.')).toBeTruthy();
  expect(ops.refreshAccess).toHaveBeenCalledTimes(1);
});

test('an older company_required answer cannot replace the ready access of a created company', async () => {
  const pending = { status: 'company_required' as const, user: { id: 'u', name: 'Ana', companyId: null }, company: null };
  const ops = operations();
  let answer: (value: ReturnType<typeof ok<typeof pending>>) => void = () => undefined;
  ops.refreshAccess.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  let finish: () => void = () => undefined;
  ops.completeCompany.mockImplementation(() => new Promise((resolve) => { finish = () => resolve(ok(ready)); }));
  let complete: () => Promise<unknown> = async () => undefined;
  function Capture() {
    const access = useAccess();
    complete = () => access.completeCompany({ name: 'Kira Store', country: 'PE' });
    return <Text>{access.state.status}</Text>;
  }
  render(<AccessProvider operations={{ ...ops, restoreSession: async () => ok(pending) }}><Capture /></AccessProvider>);
  await screen.findByText('company_required');
  let completed: Promise<unknown> = Promise.resolve();
  act(() => { completed = complete(); });
  await act(async () => returnToApp());
  await act(async () => { finish(); await completed; });
  await act(async () => answer(ok(pending)));
  expect(screen.getByText('ready')).toBeTruthy();
});

test('an older read that ends does not let a newer one be asked twice', async () => {
  const ops = operations();
  const answers: (() => void)[] = [];
  ops.refreshAccess.mockImplementation(() => new Promise((resolve) => { answers.push(() => resolve(ok(ready))); }));
  let access: ReturnType<typeof useAccess> | null = null;
  function Capture() {
    access = useAccess();
    return <Text>{access.state.status}</Text>;
  }
  render(<AccessProvider operations={ops}><Capture /></AccessProvider>);
  await screen.findByText('ready');
  act(() => { void access!.refresh(); void access!.refreshAfterChange(); });
  await act(async () => answers[0]!());
  act(() => { void access!.refresh(); });
  expect(ops.refreshAccess).toHaveBeenCalledTimes(2);
  await act(async () => answers[1]!());
});
