import { fireEvent, render, screen } from '@testing-library/react-native';
import { ok } from '@shared/functional';
import { AccessProvider, useAccess } from '@/features/users/presentation/access-provider';
import { Pressable } from 'react-native';
import { AccessGate } from '@/composition/access-gate';
import { createAuthOperations } from '@/composition/create-auth-operations';
import { notices } from '@mobile/composition/notifications';

jest.mock('@mobile/composition/whatsapp-runtime', () => ({ getWhatsAppRuntime: jest.fn(() => new Promise(() => undefined)) }));
jest.mock('@mobile/composition/notifications', () => ({
  loadCatalogReadiness: jest.fn(async () => ({ success: true, data: 'ready' })),
  noticeInbox: {},
  resolveNoticeOrder: jest.fn(),
  notices: {
    setSession: jest.fn(), flushPending: jest.fn(async () => false), sync: jest.fn(async () => 'skipped'), permission: jest.fn(async () => 'granted'),
    onTokenChange: jest.fn(() => () => undefined), enable: jest.fn(), promptOnConnected: jest.fn(),
  },
}));
jest.mock('@mobile/features/notifications/presentation/notice-responses', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return {
    NoticeResponseCapture: () => <MockText>Notice capture</MockText>,
  };
});
jest.mock('@mobile/composition/notice-opener', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { NoticeOpener: () => <MockText>Notice opener</MockText> };
});
jest.mock('@mobile/components/root-stack', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return function RootStack() { return <MockText>Private tabs</MockText>; };
});

function LogoutTrigger() {
  const { signOut } = useAccess();
  return <Pressable accessibilityRole="button" accessibilityLabel="Test logout" onPress={() => void signOut()} />;
}

jest.mock('@mobile/composition/invitations', () => ({ invitations: { list: jest.fn(async () => ({ success: true, data: { email: 'a@example.com', currentCompanyName: null, invitations: [] } })), join: jest.fn() } }));
jest.mock('@mobile/composition/account-deletion', () => ({ accountDeletion: {} }));

const ready = { status: 'ready' as const, user: { id: 'u', name: 'A', companyId: 'c' }, company: { id: 'c', name: 'Shop', country: 'PE' as const }, permissions: [], features: [] };
const operations = {
  restoreSession: jest.fn(async () => ok(ready)),
  signIn: jest.fn(async () => ok(ready)),
  register: jest.fn(async () => ok({ status: 'accepted' as const })),
  requestVerification: jest.fn(async () => ok(undefined)),
  requestPasswordReset: jest.fn(async () => ok(undefined)),
  completeCompany: jest.fn(async () => ok(ready)),
  signOut: jest.fn(async (clear: () => void) => { clear(); return ok({ remoteRevocation: 'unconfirmed' as const }); }),
};

test('only ready mounts private routes, and logout removes them', async () => {
  render(<AccessProvider operations={operations}><AccessGate /><LogoutTrigger /></AccessProvider>);
  expect(screen.queryByText('Private tabs')).toBeNull();
  await screen.findByText('Private tabs');
  fireEvent.press(screen.getByLabelText('Test logout'));
  await screen.findByText('Bienvenido a Yoyos');
  expect(screen.queryByText('Private tabs')).toBeNull();
});

test('a pending unregister is sent while signed out', async () => {
  render(<AccessProvider operations={{ ...operations, restoreSession: async () => ok(null) }}><AccessGate /></AccessProvider>);
  await screen.findByText('Bienvenido a Yoyos');
  expect(notices.flushPending).toHaveBeenCalled();
});

test('late sign-in result cannot remount private routes after logout', async () => {
  let finish!: (value: ReturnType<typeof ok<typeof ready>>) => void;
  const signIn = jest.fn(() => new Promise<ReturnType<typeof ok<typeof ready>>>((resolve) => { finish = resolve; }));
  render(<AccessProvider operations={{ ...operations, restoreSession: async () => ok(null), signIn }}><AccessGate /><LogoutTrigger /></AccessProvider>);
  fireEvent.changeText(await screen.findByLabelText('Correo *'), 'a@example.com');
  fireEvent.changeText(screen.getByLabelText('Contraseña *'), 'password');
  fireEvent.press(screen.getByLabelText('Iniciar sesión'));
  fireEvent.press(screen.getByLabelText('Test logout'));
  finish(ok(ready));
  await screen.findByText('Bienvenido a Yoyos');
  expect(screen.queryByText('Private tabs')).toBeNull();
});

test('the real composed operations connect login to the private gate', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const jwt = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, '')}.sig`;
  const client = {
    signUp: async () => ({ data: { user: { id: 'u' } }, error: null }),
    signIn: async () => ({ data: { user: { id: 'u' } }, error: null }),
    getSession: async () => ({ data: { session: { id: 's', expiresAt: '2100-01-01T00:00:00.000Z' }, user: { id: 'u', email: 'a@example.com' } }, error: null }),
    token: async () => ({ data: { token: jwt }, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  let active = false;
  const storage = { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };
  const fetcher: typeof fetch = async () => Response.json({ status: 'ready', user: { id: 'u', name: 'A', companyId: id }, company: { id, name: 'Shop', country: 'PE' }, permissions: [], features: [] });
  const composed = createAuthOperations({ ...client, getSession: async () => ({ data: active ? (await client.getSession()).data : null, error: null }), signIn: async () => { active = true; return client.signIn(); } }, storage, fetcher);
  render(<AccessProvider operations={composed}><AccessGate /></AccessProvider>);
  fireEvent.changeText(await screen.findByLabelText('Correo *'), 'a@example.com');
  fireEvent.changeText(screen.getByLabelText('Contraseña *'), 'password');
  fireEvent.press(screen.getByLabelText('Iniciar sesión'));
  await screen.findByText('Private tabs');
});

test('a rejected session check retries, then a direct null response shows login', async () => {
  let sessionReads = 0;
  const client = {
    signUp: async () => ({ data: { user: { id: 'u' } }, error: null }),
    signIn: async () => ({ data: { user: { id: 'u' } }, error: null }),
    getSession: async () => {
      sessionReads++;
      if (sessionReads === 1) throw new Error('offline');
      return null;
    },
    token: async () => ({ data: null, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const storage = { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} };
  const composed = createAuthOperations(client, storage);
  render(<AccessProvider operations={composed}><AccessGate /></AccessProvider>);

  await screen.findByText('No se pudo comprobar el acceso');
  fireEvent.press(screen.getByLabelText('Reintentar'));
  await screen.findByText('Bienvenido a Yoyos');
  expect(screen.getByLabelText('Correo *')).toBeTruthy();
  expect(sessionReads).toBe(2);
});

test('taps on notices are captured while signed out and opened only inside private routes', async () => {
  render(<AccessProvider operations={{ ...operations, restoreSession: async () => ok(null) }}><AccessGate /></AccessProvider>);
  await screen.findByText('Bienvenido a Yoyos');
  expect(screen.getByText('Notice capture')).toBeTruthy();
  expect(screen.queryByText('Notice opener')).toBeNull();
});

test('the notice opener is mounted with the private routes', async () => {
  render(<AccessProvider operations={operations}><AccessGate /></AccessProvider>);
  await screen.findByText('Private tabs');
  expect(screen.getByText('Notice opener')).toBeTruthy();
  expect(screen.getByText('Notice capture')).toBeTruthy();
});
