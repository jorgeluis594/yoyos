import { Platform } from 'react-native';
import { createAuthOperations } from '@mobile/composition/create-auth-operations';
import { deviceSteps, signOutCleanups } from '@mobile/composition/device-cleanup';
import { paymentMethodsCache, rememberPaymentMethodsCompany } from '@mobile/composition/payment-methods-session';
import { createDeletionMarkerStore } from '@mobile/features/account-deletion/infrastructure/deletion-marker';
import { readerOwnerKey } from '@mobile/features/payment-reader/domain/reader-owner';

const mockSecure = new Map<string, string>();
const mockPhone = { captured: 0, locked: null as string | null };

jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockSecure.set(key, value); },
  deleteItemAsync: async (key: string) => {
    if (mockPhone.locked && key.startsWith(mockPhone.locked)) throw new Error('locked');
    mockSecure.delete(key);
  },
}));
jest.mock('@mobile/modules/notification-reader', () => ({
  notificationReader: {
    readConfiguration: async () => ({ success: true, data: { enabled: true, ownerKey: null, packages: [], maxAgeMs: 1 } }),
    configure: async () => ({ success: true }),
    clear: async () => {
      if (mockPhone.locked === 'reader queue') return { success: false, error: { code: 'NATIVE_CALL_FAILED', message: 'no' } };
      mockPhone.captured = 0;
      return { success: true };
    },
  },
}));
jest.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache/', list: () => [] } }, File: function MockFile() { return { exists: false }; } }));
jest.mock('@mobile/features/notifications/infrastructure/expo-notifications-gateway', () => ({
  createExpoNotificationsGateway: () => ({ dismissAll: async () => undefined }), dismissShownNotices: async () => undefined,
}));
jest.mock('@mobile/composition/whatsapp-cleanup-hooks', () => ({ whatsAppCleanup: { unlink: async () => 'done', deleteDatabase: async () => undefined } }));
jest.mock('@mobile/modules/whatsapp', () => ({ WhatsApp: { deleteLocalData: async () => ({ success: true }) } }));
jest.mock('@mobile/composition/auth', () => ({ request: async () => ({ success: false, error: { code: 'NETWORK_ERROR', message: 'offline' } }) }));

beforeAll(() => {
  // The reader's hooks are bound on Android only, when its composition is first loaded.
  jest.replaceProperty(Platform, 'OS', 'android');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@mobile/composition/payment-reader');
});

const company = '00000000-0000-4000-8000-000000000001';
const method = '00000000-0000-4000-8000-000000000002';
const markers = createDeletionMarkerStore({
  getItemAsync: async (key) => mockSecure.get(key) ?? null,
  setItemAsync: async (key, value) => { mockSecure.set(key, value); },
  deleteItemAsync: async (key) => { mockSecure.delete(key); },
});

function app() {
  const client = {
    signUp: async () => ({ data: null, error: null }), signIn: async () => ({ data: null, error: null }),
    getSession: async () => ({ data: null, error: null }), token: async () => ({ data: null, error: null }),
    signOut: async () => ({ data: { success: true }, error: null }),
  };
  const storage = jest.requireMock('expo-secure-store');
  return createAuthOperations(client, storage, fetch, 'http://core', async (revocation) => { await signOutCleanups(revocation); }, () => {}, () => {},
    { ...deviceSteps, markers, accountExists: async () => ({ success: true as const, data: false }) });
}

const owner = readerOwnerKey('luis', company).replace(/[^A-Za-z0-9._-]/g, '_');

beforeEach(async () => {
  mockSecure.clear();
  mockPhone.locked = null;
  mockPhone.captured = 2;
  rememberPaymentMethodsCompany(company);
  await paymentMethodsCache.save(company, [{ id: method, name: 'Yape', kind: 'digital_wallet', visibleToBuyers: true, walletProvider: 'yape' }]);
  mockSecure.set(`yoyos_payment_reader_country_${owner}`, 'PE');
  mockSecure.set('yoyos_notice_registration', '{}');
  await markers.write({ userId: 'luis', companyId: company, scope: 'membership', companyName: 'Kira Store', state: 'deleted' });
});

async function failsThenFinishes(locked: string) {
  mockPhone.locked = locked;
  expect(await app().settleDeletionAtStart(() => {})).toMatchObject({ cleared: false });
  expect(mockSecure.has('yoyos_account_deletion_v1')).toBe(true);
  mockPhone.locked = null;
  expect(await app().settleDeletionAtStart(() => {})).toMatchObject({ cleared: true });
  expect([...mockSecure.keys()]).toEqual([]);
}

test('read payments that could not be cleared keep the marker and go at the next opening', async () => {
  await failsThenFinishes('reader queue');
  expect(mockPhone.captured).toBe(0);
});

test('a payment method, reader state or notice registration that could not be deleted keeps the marker and goes at the next opening', async () => {
  for (const locked of [`yoyos_payment_method_${company}`, 'yoyos_payment_reader_country', 'yoyos_notice_registration']) {
    mockSecure.clear();
    await paymentMethodsCache.save(company, [{ id: method, name: 'Yape', kind: 'digital_wallet', visibleToBuyers: true, walletProvider: 'yape' }]);
    mockSecure.set(`yoyos_payment_reader_country_${owner}`, 'PE');
    mockSecure.set('yoyos_notice_registration', '{}');
    await markers.write({ userId: 'luis', companyId: company, scope: 'membership', companyName: 'Kira Store', state: 'deleted' });
    await failsThenFinishes(locked);
  }
});

test('a normal sign-out still ends when a clean-up fails', async () => {
  mockPhone.locked = 'reader queue';
  expect(await signOutCleanups('confirmed')).toBe('failed');
  expect(await app().signOut()).toMatchObject({ success: true });
});
