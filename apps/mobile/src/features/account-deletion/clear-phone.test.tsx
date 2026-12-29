import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessGate } from '@/composition/access-gate';
import { AccessProvider } from '@/features/users/presentation/access-provider';
import { createAuthOperations } from '@mobile/composition/create-auth-operations';
import { deviceSteps, signOutCleanups } from '@mobile/composition/device-cleanup';
import { rememberPaymentMethodsCompany, paymentMethodsCache } from '@mobile/composition/payment-methods-session';
import { bindReaderAccountHooks } from '@mobile/composition/reader-account-hooks';
import { whatsAppCleanup } from '@mobile/composition/whatsapp-cleanup-hooks';
import { getWhatsAppRuntime } from '@mobile/composition/whatsapp-runtime';
import { createAccountExistsCheck } from '@mobile/features/account-deletion/infrastructure/account-deletion-api';
import { createDeletionMarkerStore } from '@mobile/features/account-deletion/infrastructure/deletion-marker';
import { pendingAdditionStore, pendingOrderStore } from '@mobile/features/orders/composition-pending-sales';
import i18n from '@mobile/i18n';

/** The phone: secure storage, database files and what the native modules keep. */
const mockPhone = {
  secure: new Map<string, string>(),
  databases: new Map<string, { close(): void }>(),
  nativeWhatsApp: false,
  readPayments: 0,
  events: [] as string[],
  holdCredentials: null as Promise<void> | null,
  failures: new Set<'database' | 'markerRemove' | 'secureRead'>(),
};

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => {
    if (mockPhone.failures.has('secureRead') && key === 'yoyos_account_deletion_v1') throw new Error('unreadable');
    return mockPhone.secure.get(key) ?? null;
  },
  setItemAsync: async (key: string, value: string) => { mockPhone.secure.set(key, value); },
  deleteItemAsync: async (key: string) => {
    if (mockPhone.failures.has('markerRemove') && key === 'yoyos_account_deletion_v1') throw new Error('locked');
    mockPhone.secure.delete(key);
  },
}));
jest.mock('expo-sqlite', () => {
  const { openTestDatabase } = jest.requireActual('@mobile/features/whatsapp/infrastructure/node-sqlite-database');
  return {
    defaultDatabaseDirectory: '/databases',
    openDatabaseAsync: async (name: string) => {
      const database = mockPhone.databases.get(name) ?? openTestDatabase();
      mockPhone.databases.set(name, database);
      const real = database as ReturnType<typeof openTestDatabase>;
      return {
        execAsync: real.execAsync,
        runAsync: (sql: string, params: unknown[] = []) => real.runAsync(sql, params),
        getAllAsync: (sql: string, params: unknown[] = []) => real.getAllAsync(sql, params),
        getFirstAsync: async (sql: string, params: unknown[] = []) =>
          sql === 'PRAGMA cipher_version' ? { cipher_version: '4' } : real.getFirstAsync(sql, params),
        closeAsync: async () => undefined,
      };
    },
    deleteDatabaseAsync: async (name: string) => {
      if (mockPhone.failures.has('database')) throw new Error('cannot delete');
      mockPhone.databases.delete(name);
    },
  };
});
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/', list: () => [] } },
  File: function MockFile(_directory: string, fileName: string) { return { exists: mockPhone.databases.has(fileName) }; },
}));
jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: async (size: number) => new Uint8Array(size).fill(7),
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
}));
jest.mock('@mobile/modules/whatsapp', () => {
  const { createWhatsAppClient } = jest.requireActual('@mobile/modules/whatsapp/client');
  const done = async () => ({ success: true });
  return {
    WhatsApp: createWhatsAppClient(() => ({
      addListener: () => ({ remove: () => undefined }),
      initialize: async () => ({ success: true, data: { state: 'disconnected' } }),
      connect: async () => { mockPhone.nativeWhatsApp = true; return { success: true }; },
      disconnect: done,
      logout: done,
      readInbox: async () => ({ success: true, data: { entries: [] } }),
      deleteLocalData: async () => { mockPhone.events.push('clean-up'); mockPhone.nativeWhatsApp = false; return { success: true }; },
    })),
  };
});
jest.mock('@mobile/features/notifications/infrastructure/expo-notifications-gateway', () => ({ createExpoNotificationsGateway: () => ({ dismissAll: async () => undefined }), dismissShownNotices: async () => undefined }));
jest.mock('@mobile/composition/auth', () => ({
  request: async () => ({ success: false, error: { code: 'NETWORK_ERROR', message: 'offline' } }),
  sessionGeneration: () => 0,
}));
jest.mock('@mobile/features/orders/order-link-composition', () => ({ orderLinks: {} }));
jest.mock('@mobile/composition/notifications', () => ({
  loadCatalogReadiness: jest.fn(async () => ({ success: true, data: 'ready' })), noticeInbox: {}, resolveNoticeOrder: jest.fn(),
  notices: {
    setSession: jest.fn(), flushPending: jest.fn(async () => false), sync: jest.fn(async () => 'skipped'), permission: jest.fn(async () => 'granted'),
    onTokenChange: jest.fn(() => () => undefined), enable: jest.fn(), promptOnConnected: jest.fn(),
  },
}));
jest.mock('@mobile/features/notifications/presentation/notice-responses', () => ({ NoticeResponseCapture: () => null }));
jest.mock('@mobile/composition/notice-opener', () => ({ NoticeOpener: () => null }));
// The ready tree stands for the screen that confirms the deletion, which asks the access to clear the phone.
jest.mock('@mobile/components/root-stack', () => {
  const { Pressable } = jest.requireActual('react-native');
  // The provider of this registry: `requireActual` would give another context.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useAccess } = require('@/features/users/presentation/access-provider');
  return function RootStack() {
    const { clearDeletedAccount } = useAccess();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect } = require('react');
    useEffect(() => () => { mockPhone.events.push('screens gone'); }, [useEffect]);
    return <Pressable accessibilityRole="button" accessibilityLabel="Confirm deletion" onPress={() => clearDeletedAccount({ userId: 'luis', companyId: '00000000-0000-4000-8000-000000000001', scope: 'membership', companyName: 'Kira Store', state: 'deleted' })} />;
  };
});
jest.mock('@mobile/composition/invitations', () => ({ invitations: {} }));
jest.mock('@mobile/composition/account-deletion', () => ({ accountDeletion: {} }));

const company = '00000000-0000-4000-8000-000000000001';
const otherCompany = '00000000-0000-4000-8000-000000000002';
const people = {
  'luis@example.com': { userId: 'luis', companyId: company },
  'marta@example.com': { userId: 'marta', companyId: otherCompany },
  'rosa@example.com': { userId: 'rosa-new', companyId: otherCompany },
} as const;
type Email = keyof typeof people;

const markerKey = 'yoyos_account_deletion_v1';
const cookieKey = 'yoyos_mobile_cookie';
const order = '00000000-0000-4000-8000-000000000010';
const sale = {
  companyId: company, id: order, version: 2 as const, shownTotal: { amount: 10, currency: 'PEN' as const },
  request: { id: order, items: [{ variantId: order, quantity: 1 }], payments: [{ method: 'cash', amount: 10 }] },
};

let existing: Set<string>;
let online: boolean;
let sent: string[];

function app({ checkAnswers = true } = {}) {
  const SecureStore = jest.requireMock('expo-secure-store');
  const signedIn = () => mockPhone.secure.get(cookieKey) as Email | undefined;
  const token = `e30.${btoa(JSON.stringify({ exp: 4_102_444_800 })).replace(/=/g, '')}.sig`;
  const client = {
    signUp: async () => ({ data: null, error: null }),
    signIn: async ({ email }: { email: string }) => {
      sent.push('credentials');
      await mockPhone.holdCredentials;
      await SecureStore.setItemAsync(cookieKey, email);
      return { data: { user: { id: people[email as Email].userId } }, error: null };
    },
    getSession: async () => {
      const email = signedIn();
      return { data: email ? { session: { id: 's', expiresAt: '2100-01-01T00:00:00.000Z' }, user: { id: people[email].userId, email } } : null, error: null };
    },
    token: async () => ({ data: { token }, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const fetcher = (async (input: string, init?: RequestInit) => {
    if (!online) throw new Error('offline');
    if (input.endsWith('/api/account-deletion/check')) {
      sent.push('check');
      if (!checkAnswers) return new Response(null, { status: 429 });
      return Response.json({ exists: existing.has(JSON.parse(String(init?.body)).userId) });
    }
    const person = people[signedIn()!];
    return Response.json({
      status: 'ready', user: { id: person.userId, name: 'A', companyId: person.companyId },
      company: { id: person.companyId, name: 'Shop', country: 'PE' }, permissions: [], features: [],
    });
  }) as typeof fetch;
  return createAuthOperations(client, SecureStore, fetcher, 'http://core', async (revocation) => { await signOutCleanups(revocation); }, () => {}, () => {},
    { ...deviceSteps, markers: createDeletionMarkerStore(SecureStore), accountExists: createAccountExistsCheck(fetcher, 'http://core') });
}

const signIn = (operations: ReturnType<typeof app>, email: Email) => operations.signIn({ email, password: 'password' });

function writeMarker(state: 'sent' | 'deleted', userId = 'luis', scope = 'membership') {
  mockPhone.secure.set(markerKey, JSON.stringify({ userId, companyId: company, scope, companyName: 'Kira Store', state }));
}

async function linkWhatsApp(companyId: string, userId: string) {
  const runtime = await getWhatsAppRuntime();
  runtime.setIdentity({ companyId, userId });
  expect(await runtime.linkAccount()).toMatchObject({ success: true });
  const database = mockPhone.databases.get('yoyos-whatsapp.db') as unknown as { runAsync(sql: string, params: unknown[]): Promise<unknown> };
  await database.runAsync(
    `INSERT INTO whatsapp_messages (id, link_id, company_id, account_id, chat_id, whatsapp_message_id, direction, arrival_seq, stored_at, content_type, text, sync_state)
     SELECT ?, id, company_id, '1@lid', '2@lid', ?, 'incoming', (SELECT COALESCE(MAX(arrival_seq), 0) + 1 FROM whatsapp_messages), 0, 'text', 'Hola', 'pending' FROM whatsapp_links WHERE ended_at IS NULL`,
    [`message-${userId}`, `message-${userId}`],
  );
}

async function chats() {
  const database = mockPhone.databases.get('yoyos-whatsapp.db') as unknown as { getAllAsync(sql: string, params: unknown[]): Promise<{ id: string }[]> } | undefined;
  return database ? (await database.getAllAsync('SELECT id FROM whatsapp_messages', [])).map((row) => row.id) : [];
}

/** Luis's phone: session, WhatsApp linked with chats, an unsent sale, an unconfirmed addition, a printer, a branch and read payments. */
async function usedPhone() {
  mockPhone.secure.set(cookieKey, 'luis@example.com');
  await linkWhatsApp(company, 'luis');
  await pendingOrderStore.save(sale as never);
  await pendingAdditionStore.save(company, order, { additionId: order, variantId: order, quantity: 1, label: 'Polo' });
  rememberPaymentMethodsCompany(company);
  await paymentMethodsCache.save(company, [{ id: order, name: 'Yape', kind: 'digital_wallet', visibleToBuyers: true, walletProvider: 'yape' }]);
  mockPhone.secure.set('printing.printer.v1', '{}');
  mockPhone.secure.set(`yoyos_sale_branch_${company}_luis`, order);
  mockPhone.readPayments = 2;
}

beforeEach(async () => {
  mockPhone.failures.clear();
  // The app's single runtime is forgotten with its database, so every test starts from a new installation.
  await whatsAppCleanup.deleteDatabase();
  mockPhone.secure.clear();
  mockPhone.databases.clear();
  mockPhone.nativeWhatsApp = false;
  mockPhone.readPayments = 0;
  mockPhone.events = [];
  mockPhone.holdCredentials = null;
  existing = new Set(['marta', 'rosa-new']);
  online = true;
  sent = [];
  bindReaderAccountHooks({ onSignedIn: () => {}, onSignedOut: () => { mockPhone.readPayments = 0; }, onAccessLost: () => {} });
  await i18n.changeLanguage('es');
});

test('clears chats, link, sales, read payments and session after deleting', async () => {
  await usedPhone();
  await render(<AccessProvider operations={app()}><AccessGate /></AccessProvider>);
  await screen.findByRole('button', { name: 'Confirm deletion' });
  // As the screen that confirms does: the marker is written before the request.
  writeMarker('sent');
  await fireEvent.press(await screen.findByRole('button', { name: 'Confirm deletion' }));
  expect(await screen.findByText('Tu cuenta fue eliminada.')).toBeOnTheScreen();
  expect(screen.queryByText(/Desinstala la app/)).toBeNull();
  expect([...mockPhone.secure.keys()]).toEqual([]);
  expect(mockPhone.databases.size).toBe(0);
  expect(mockPhone.nativeWhatsApp).toBe(false);
  expect(mockPhone.readPayments).toBe(0);
});

test('finishes the clean-up at the next opening when the app closed midway', async () => {
  await usedPhone();
  // Closed before the answer arrived: core says that the account is gone.
  writeMarker('sent', 'luis', 'company');
  await render(<AccessProvider operations={app()}><AccessGate /></AccessProvider>);
  expect(await screen.findByText('Kira Store fue eliminada. Terminaremos de borrar sus datos en un máximo de 30 días.')).toBeOnTheScreen();
  expect(screen.queryByText(/Desinstala la app/)).toBeNull();
  expect([...mockPhone.secure.keys()]).toEqual([]);
  expect(mockPhone.databases.size).toBe(0);
  await fireEvent.press(screen.getByRole('button', { name: 'Volver al inicio' }));
  expect(await screen.findByText('Bienvenido a Yoyos')).toBeOnTheScreen();
});

test('asks to uninstall when the phone could not be cleared', async () => {
  await i18n.changeLanguage('pt-BR');
  await usedPhone();
  mockPhone.failures.add('database');
  writeMarker('deleted');
  await render(<AccessProvider operations={app()}><AccessGate /></AccessProvider>);
  expect(await screen.findByText('Não foi possível apagar os dados deste telefone. Desinstale o app para removê-los.')).toBeOnTheScreen();
  expect(screen.getByText('Sua conta foi excluída.')).toBeOnTheScreen();
  // The other steps still ran, the database keeps the key that opens it and the marker stays to try again.
  expect([...mockPhone.secure.keys()].sort()).toEqual([markerKey, 'yoyos_whatsapp_database_key_v1']);
  expect(JSON.parse(mockPhone.secure.get(markerKey)!)).toMatchObject({ state: 'deleted' });
});

test('after a failed clean-up, another account signs in and keeps its chats, link and session at the next openings', async () => {
  await usedPhone();
  mockPhone.failures.add('database');
  writeMarker('deleted');
  const operations = app();
  expect(await operations.settleDeletionAtStart(() => {})).toMatchObject({ cleared: false });
  expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: true });
  expect(mockPhone.secure.has(markerKey)).toBe(false);
  await linkWhatsApp(otherCompany, 'marta');
  mockPhone.failures.clear();
  for (let opening = 0; opening < 3; opening++) {
    const next = app();
    expect(await next.settleDeletionAtStart(() => {})).toBeNull();
    expect(await next.restoreSession()).toMatchObject({ success: true, data: { user: { id: 'marta' } } });
  }
  expect(await chats()).toContain('message-marta');
  expect((await (await getWhatsAppRuntime()).links.active())).toMatchObject({ success: true, data: { companyId: otherCompany } });
});

test('after a start without connection, another account signs in and nothing of it is cleared', async () => {
  await usedPhone();
  writeMarker('sent');
  online = false;
  const operations = app();
  expect(await operations.settleDeletionAtStart(() => {})).toBeNull();
  expect(mockPhone.secure.has(markerKey)).toBe(true);
  expect(await chats()).toEqual(['message-luis']);
  online = true;
  expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: true });
  // The deleted account is asked about, and its data goes, before the new credentials are sent.
  expect(sent).toEqual(['check', 'credentials']);
  expect(mockPhone.secure.get(cookieKey)).toBe('marta@example.com');
  expect(mockPhone.secure.has(markerKey)).toBe(false);
  expect(await chats()).toEqual([]);
});

test('a sign-in without an answer about the deletion removes the marker and clears nothing', async () => {
  await usedPhone();
  writeMarker('sent');
  // Core answers the access, but not the check.
  existing = new Set();
  const operations = app({ checkAnswers: false });
  await signIn(operations, 'marta@example.com');
  expect(mockPhone.secure.has(markerKey)).toBe(false);
  expect(mockPhone.secure.get(cookieKey)).toBe('marta@example.com');
  expect(await chats()).toEqual(['message-luis']);
});

test('signing in again with the same email after deleting never clears the new account', async () => {
  writeMarker('sent', 'rosa', 'company');
  const operations = app();
  expect(await signIn(operations, 'rosa@example.com')).toMatchObject({ success: true });
  await linkWhatsApp(otherCompany, 'rosa-new');
  const next = app();
  expect(await next.settleDeletionAtStart(() => {})).toBeNull();
  expect(await next.restoreSession()).toMatchObject({ success: true, data: { user: { id: 'rosa-new' } } });
  expect(await chats()).toEqual(['message-rosa-new']);
});

test('an account that still exists loses the marker and nothing else', async () => {
  await usedPhone();
  writeMarker('sent', 'marta');
  expect(await app().settleDeletionAtStart(() => {})).toBeNull();
  expect(mockPhone.secure.has(markerKey)).toBe(false);
  expect(mockPhone.secure.has(cookieKey)).toBe(true);
  expect(await chats()).toEqual(['message-luis']);
});

test('a marker that cannot be read clears nothing and the next sign-in removes it and continues', async () => {
  for (const damaged of ['{', JSON.stringify({ userId: 'luis' })]) {
    mockPhone.secure.set(markerKey, damaged);
    const operations = app();
    expect(await operations.settleDeletionAtStart(() => {})).toBeNull();
    expect(mockPhone.secure.has(markerKey)).toBe(true);
    expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: true });
    expect(mockPhone.secure.has(markerKey)).toBe(false);
  }
  writeMarker('deleted');
  mockPhone.failures.add('secureRead');
  expect(await signIn(app(), 'marta@example.com')).toMatchObject({ success: true });
  expect(mockPhone.secure.has(markerKey)).toBe(false);
  expect(sent).not.toContain('check');
});

test('sign-in stops when the marker cannot be removed, and works once it can', async () => {
  writeMarker('sent', 'marta');
  mockPhone.failures.add('markerRemove');
  const operations = app();
  expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: false, error: { cause: { code: 'SECURE_STORAGE_ERROR' } } });
  expect(sent).not.toContain('credentials');
  mockPhone.failures.clear();
  expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: true });
});

const luisDeletion = { userId: 'luis', companyId: company, scope: 'membership', companyName: 'Kira Store', state: 'sent' } as const;
const clearing = async () => { mockPhone.events.push('clearing'); };

test('a confirmation that arrives after another account signed in clears nothing of it', async () => {
  writeMarker('sent');
  existing.add('luis');
  const operations = app();
  expect(await signIn(operations, 'marta@example.com')).toMatchObject({ success: true });
  await linkWhatsApp(otherCompany, 'marta');
  expect(await operations.clearDeletedAccount(luisDeletion, clearing)).toBeNull();
  expect(mockPhone.events).toEqual([]);
  expect(mockPhone.secure.get(cookieKey)).toBe('marta@example.com');
  expect(await chats()).toEqual(['message-marta']);
});

test("a confirmation that arrives while another account's credentials are being sent waits and clears nothing", async () => {
  writeMarker('sent');
  existing.add('luis');
  let release!: () => void;
  mockPhone.holdCredentials = new Promise<void>((resolve) => { release = resolve; });
  const operations = app();
  const signingIn = signIn(operations, 'marta@example.com');
  const confirmed = operations.clearDeletedAccount(luisDeletion, clearing);
  release();
  expect(await signingIn).toMatchObject({ success: true });
  expect(await confirmed).toBeNull();
  expect(mockPhone.events).toEqual([]);
  expect(mockPhone.secure.get(cookieKey)).toBe('marta@example.com');
});

test("a refused clean-up leaves the other account's screens open", async () => {
  mockPhone.secure.set(cookieKey, 'marta@example.com');
  await render(<AccessProvider operations={app()}><AccessGate /></AccessProvider>);
  await fireEvent.press(await screen.findByRole('button', { name: 'Confirm deletion' }));
  expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeOnTheScreen();
  expect(mockPhone.events).toEqual([]);
  expect(mockPhone.secure.has(cookieKey)).toBe(true);
});

test('the screens are gone before the clean-up starts', async () => {
  mockPhone.secure.set(cookieKey, 'luis@example.com');
  await render(<AccessProvider operations={app()}><AccessGate /></AccessProvider>);
  await screen.findByRole('button', { name: 'Confirm deletion' });
  writeMarker('sent');
  await fireEvent.press(screen.getByRole('button', { name: 'Confirm deletion' }));
  expect(await screen.findByText('Tu cuenta fue eliminada.')).toBeOnTheScreen();
  expect(mockPhone.events).toEqual(['screens gone', 'clean-up']);
});

test('a confirmation with a marker that cannot be read ends the session, clears nothing else and asks to uninstall', async () => {
  await usedPhone();
  mockPhone.secure.set(markerKey, '{');
  expect(await app().clearDeletedAccount(luisDeletion, clearing)).toMatchObject({ scope: 'membership', companyName: 'Kira Store', cleared: false });
  expect(mockPhone.secure.get(markerKey)).toBe('{');
  expect(mockPhone.secure.has(cookieKey)).toBe(false);
  expect(await chats()).toEqual(['message-luis']);
});

test('confirming again after a failed clean-up finishes it', async () => {
  await usedPhone();
  writeMarker('sent');
  mockPhone.failures.add('database');
  const operations = app();
  expect(await operations.clearDeletedAccount(luisDeletion, clearing)).toMatchObject({ cleared: false });
  mockPhone.failures.clear();
  expect(await operations.clearDeletedAccount(luisDeletion, clearing)).toMatchObject({ cleared: true });
  expect([...mockPhone.secure.keys()]).toEqual([]);
});
