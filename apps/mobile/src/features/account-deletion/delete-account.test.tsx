import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler, Linking, Text } from 'react-native';
import type { DeletionPreview } from '@shared/contracts/account-deletion';
import { err, ok } from '@shared/functional';
import HomeScreen from '@mobile/app/(tabs)/index';
import SettingsIndex from '@mobile/app/(tabs)/settings/index';
import { createDeletionSettlement } from '@mobile/features/account-deletion/application/settle-deletion';
import { createDeletionMarkerStore } from '@mobile/features/account-deletion/infrastructure/deletion-marker';
import { DeleteAccountScreen } from '@mobile/features/account-deletion/presentation/delete-account-screen';
import { ClearingDeviceScreen, DeletedScreen } from '@mobile/features/account-deletion/presentation/deleted-screen';
import { PrivacyPolicyButton } from '@mobile/features/account-deletion/presentation/privacy-policy-button';
import { adminPermissions, sellerPermissions } from '@mobile/features/users/application/permissions.fixture';
import type { UserAccess } from '@mobile/features/users/application/user-access';
import { AccessDeactivatedScreen } from '@mobile/features/users/presentation/access-deactivated-screen';
import { AccessProvider, useAccess } from '@mobile/features/users/presentation/access-provider';
import { AccessScreen } from '@mobile/features/users/presentation/access-screen';
import i18n from '@mobile/i18n';

const mockPush = jest.fn();
const mockRequest = jest.fn();
const mockOnline = jest.fn(async () => true);
const mockSales = jest.fn(async (): Promise<unknown> => ({ success: true, data: [] }));
const mockMessages = jest.fn(async () => ({ success: true, data: false }));
type Invitations = Readonly<{ success: true; data: Readonly<{ email: string; currentCompanyName: null; invitations: never[] }> }>;
const noInvitations: Invitations = { success: true, data: { email: 'ana@example.com', currentCompanyName: null, invitations: [] } };
const mockInvitations = jest.fn(async (): Promise<Invitations> => noInvitations);
const mockSecure = new Map<string, string>();

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn() }), useFocusEffect: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockSecure.set(key, value); },
  deleteItemAsync: async (key: string) => { mockSecure.delete(key); },
}));
jest.mock('@mobile/composition/auth', () => ({ request: (path: string, init?: RequestInit) => mockRequest(path, init) }));
jest.mock('@mobile/composition/whatsapp-runtime', () => ({ getWhatsAppRuntime: async () => ({ store: { hasUnsynced: () => mockMessages() } }) }));
jest.mock('@mobile/features/orders/composition-pending-sales', () => ({ pendingOrderStore: { list: () => mockSales() } }));
jest.mock('@mobile/composition/invitations', () => ({ invitations: { list: () => mockInvitations() } }));
jest.mock('@mobile/shared/infrastructure/is-online', () => ({ isOnline: () => mockOnline() }));
jest.mock('@mobile/shared/infrastructure/core-url', () => ({ coreUrl: 'http://core' }));
jest.mock('@mobile/composition/payment-reader-controller', () => ({ paymentReaderControllerFor: () => null, isPaymentReaderOffered: () => false }));
jest.mock('@mobile/features/app-updates/composition', () => ({ appUpdates: { currentVersion: () => '1.0.0' } }));
jest.mock('@mobile/features/printing/presentation/store-printer-settings-row', () => ({ StorePrinterSettingsRow: () => null }));
jest.mock('@mobile/features/payment-reader/presentation/payment-reader-settings-row', () => ({ PaymentReaderSettingsRow: () => null }));
jest.mock('@mobile/features/payment-reader/presentation/reader-indicator', () => ({ ReaderIndicator: () => null }));

const company = { id: 'c1', name: 'Kira Store', country: 'PE' } as const;
const ready = (permissions: readonly string[] = sellerPermissions): UserAccess =>
  ({ status: 'ready', user: { id: 'u1', name: 'Ana', companyId: 'c1' }, company, permissions, features: [] });
const email = 'ana@example.com';
const membership: DeletionPreview = { scope: 'membership', email, companyName: 'Kira Store', otherAdministrator: false, attendsChats: false, readsPayments: false, assistants: false };
const business: DeletionPreview = { scope: 'company', email, companyName: 'Kira Store', otherPeople: false, taxDocuments: { any: false, unconfirmed: 0 } };
const refusal = (status: number) => err({ code: status === 429 ? 'RATE_LIMITED' : 'API_ERROR', message: 'refused', http: { status, body: {} } });

/** Core: what the preview shows and what the confirmation answers. */
let preview: DeletionPreview | null;
let confirmation: () => unknown;
let exists: boolean;
/** The phone, as the real settlement sees it. */
let cleared: string[];
let access: UserAccess | null;
const posts = () => mockRequest.mock.calls.filter(([, init]) => init?.method === 'POST');

beforeEach(async () => {
  await i18n.changeLanguage('es');
  mockSecure.clear();
  mockPush.mockClear();
  mockRequest.mockReset();
  mockOnline.mockResolvedValue(true);
  mockSales.mockResolvedValue({ success: true, data: [] });
  mockMessages.mockResolvedValue({ success: true, data: false });
  mockInvitations.mockImplementation(async () => noInvitations);
  preview = membership;
  confirmation = () => ok({ deleted: 'membership' });
  exists = true;
  cleared = [];
  access = ready();
  mockRequest.mockImplementation(async (_path: string, init?: RequestInit) =>
    init?.method === 'POST' ? confirmation() : preview ? ok(preview) : refusal(410));
  jest.spyOn(global, 'fetch').mockImplementation(async () => Response.json({ exists }));
});
afterEach(() => jest.restoreAllMocks());

function operations(steps: Readonly<{ failing?: boolean }> = {}) {
  const step = (name: string) => async () => { cleared.push(name); return 'done' as const; };
  const settlement = createDeletionSettlement({
    markers: createDeletionMarkerStore(jest.requireMock('expo-secure-store')),
    accountExists: async () => ok(exists),
    unlinkWhatsApp: step('link'), deleteWhatsAppDatabase: steps.failing ? async () => 'failed' : step('chats'),
    deleteWhatsAppState: step('state'), runSignOutCleanups: step('cleanups'), deleteAccountData: step('data'), clearSession: step('session'),
  });
  return {
    restoreSession: async () => ok(access), refreshAccess: jest.fn(async () => { access = null; return err({ code: 'UNAUTHENTICATED' as const, message: 'gone' }); }),
    signIn: jest.fn(), register: jest.fn(), requestVerification: jest.fn(), completeCompany: jest.fn(), signOut: jest.fn(),
    requestPasswordReset: jest.fn(async () => ok(undefined)),
    clearDeletedAccount: settlement.afterDeletion,
  };
}

function Gate({ person }: { person: Readonly<{ companyId: string | null; deactivated?: boolean }> }) {
  const { state, leaveDeletion } = useAccess();
  if (state.status === 'clearing_device') return <ClearingDeviceScreen />;
  if (state.status === 'account_deleted') return <DeletedScreen outcome={state.outcome} onContinue={leaveDeletion} />;
  if (state.status === 'signed_out') return <Text>Sign-in screen</Text>;
  return state.status === 'checking' ? null : <DeleteAccountScreen person={{ userId: 'u1', ...person }} onClose={() => {}} />;
}

const open = (composed = operations(), person: Readonly<{ companyId: string | null; deactivated?: boolean }> = { companyId: 'c1' }) =>
  render(<AccessProvider operations={composed}><Gate person={person} /></AccessProvider>);

async function check() {
  const button = await screen.findByRole('button', { name: 'Comprobar' });
  await act(async () => { fireEvent.press(button); });
}

async function confirm(button = 'Eliminar mi cuenta') {
  fireEvent.changeText(await screen.findByLabelText('Tu contraseña *'), 'secret');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: button })); });
}

test('a seller opens Cuenta from Inicio and an administrator from Configuración', async () => {
  const at = async (permissions: readonly string[], node: React.ReactElement) => {
    access = ready(permissions);
    const view = render(<AccessProvider operations={operations()}>{node}</AccessProvider>);
    await view.findAllByText(/./);
    return view;
  };
  const seller = await at(sellerPermissions, <HomeScreen />);
  fireEvent.press(seller.getByRole('button', { name: 'Cuenta' }));
  expect(mockPush).toHaveBeenLastCalledWith('/account');
  seller.unmount();
  const admin = await at(adminPermissions, <HomeScreen />);
  expect(admin.queryByRole('button', { name: 'Cuenta' })).toBeNull();
  admin.unmount();
  mockPush.mockClear();
  const settings = await at(adminPermissions, <SettingsIndex />);
  fireEvent.press(settings.getByText('Cuenta'));
  expect(mockPush).toHaveBeenLastCalledWith('/account');
});

const notices = {
  es: ['seguirá abierta', 'los chats dejarán de llegar', 'lee los pagos de Yape', 'asistentes de IA'],
  'pt-BR': ['continuará aberta', 'as conversas deixarão de chegar', 'lê os pagamentos de Yape', 'assistentes de IA'],
} as const;

test.each(['es', 'pt-BR'] as const)('shows each notice only when it applies, in Spanish and Portuguese (%s)', async (language) => {
  await i18n.changeLanguage(language);
  const pt = language === 'pt-BR';
  const absent = open();
  await screen.findByText(pt ? 'Conta: ana@example.com' : 'Cuenta: ana@example.com');
  for (const notice of notices[language]) expect(screen.queryByText(new RegExp(notice))).toBeNull();
  absent.unmount();

  preview = { ...membership, otherAdministrator: true, attendsChats: true, readsPayments: true, assistants: true };
  const present = open();
  await screen.findByText(pt ? 'Conta: ana@example.com' : 'Cuenta: ana@example.com');
  for (const notice of notices[language]) expect(screen.getByText(new RegExp(notice))).toBeTruthy();
  present.unmount();

  preview = business;
  const alone = open();
  await screen.findByRole('button', { name: pt ? 'Excluir conta e negócio' : 'Eliminar cuenta y negocio' });
  expect(screen.getByText(new RegExp(pt ? '30 dias' : '30 días'))).toBeTruthy();
  expect(screen.queryByText(new RegExp('boleta'))).toBeNull();
  expect(screen.queryByText(new RegExp('administracion@yoyos.lat'))).toBeNull();
  alone.unmount();

  preview = { ...business, otherPeople: true, taxDocuments: { any: true, unconfirmed: 2 } };
  open();
  await screen.findByText(new RegExp(pt ? '^2 boletas ou facturas ainda' : '^2 boletas o facturas todavía'));
  expect(screen.getByText(new RegExp(pt ? 'contas da sua equipe' : 'cuentas de tu equipo'))).toBeTruthy();
  expect(screen.getByText(new RegExp('SUNAT'))).toBeTruthy();
  // «Escríbenos» comes with where to write.
  expect(screen.getByText(pt ? 'Nosso e-mail: administracion@yoyos.lat' : 'Nuestro correo: administracion@yoyos.lat')).toBeTruthy();
});

test('warns about unsent sales, with another text for a deactivated person', async () => {
  const quiet = open();
  await screen.findByText('Cuenta: ana@example.com');
  expect(screen.queryByText(/sin enviar a Yoyos/)).toBeNull();
  quiet.unmount();

  mockMessages.mockResolvedValue({ success: true, data: true });
  const messages = open();
  await screen.findByText(/ventas o mensajes sin enviar a Yoyos/);
  messages.unmount();

  // The messages of a deactivated person are not counted, only their sales.
  const silent = open(operations(), { companyId: 'c1', deactivated: true });
  await screen.findByText('Cuenta: ana@example.com');
  expect(screen.queryByText(/no se enviarán solas/)).toBeNull();
  silent.unmount();

  mockSales.mockResolvedValue({ success: true, data: [{}] });
  access = { status: 'deactivated', user: { id: 'u1', name: 'Ana', companyId: 'c1' }, company };
  render(<AccessProvider operations={operations()}><AccessDeactivatedScreen companyName="Kira Store" unsentSales={() => null} /></AccessProvider>);
  fireEvent.press(await screen.findByRole('button', { name: 'Eliminar mi cuenta' }));
  await screen.findByText(/no se enviarán solas/);
});

test('a person without a business deletes their account from the company form', async () => {
  access = { status: 'company_required', user: { id: 'u1', name: 'Ana', companyId: null }, company: null };
  preview = { scope: 'account', email };
  confirmation = () => ok({ deleted: 'account' });
  render(<AccessProvider operations={operations()}><Form /></AccessProvider>);
  await screen.findByRole('button', { name: 'Eliminar mi cuenta' });
  expect(screen.getByRole('button', { name: 'Política de privacidad' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Eliminar mi cuenta' }));
  await confirm();
  await screen.findByText('Tu cuenta fue eliminada.');
});

function Form() {
  const { state, leaveDeletion } = useAccess();
  if (state.status === 'account_deleted') return <DeletedScreen outcome={state.outcome} onContinue={leaveDeletion} />;
  return state.status === 'company_required' ? <AccessScreen /> : null;
}

test('writes the marker before the request, and clears the phone once core confirms', async () => {
  let marker: string | undefined;
  confirmation = () => { marker = mockSecure.get('yoyos_account_deletion_v1'); return ok({ deleted: 'membership' }); };
  open();
  await confirm();
  await screen.findByText('Tu cuenta fue eliminada.');
  expect(JSON.parse(marker!)).toMatchObject({ userId: 'u1', companyId: 'c1', scope: 'membership', state: 'sent' });
  expect(cleared).toEqual(['link', 'chats', 'state', 'cleanups', 'data', 'session']);
});

test('asks to uninstall on the confirmation when a step of the clean-up fails', async () => {
  open(operations({ failing: true }));
  await confirm();
  await screen.findByText(/Desinstala la app/);
});

test('a refusal deletes nothing, removes the marker and says why', async () => {
  open();
  confirmation = () => refusal(422);
  await confirm();
  await screen.findByText('La contraseña no es correcta.');
  confirmation = () => refusal(429);
  await confirm();
  await screen.findByText(/Demasiados intentos/);
  confirmation = () => { preview = business; return refusal(409); };
  await confirm();
  await screen.findByText('Tu equipo cambió. Revisa qué se eliminará.');
  await screen.findByRole('button', { name: 'Eliminar cuenta y negocio' });
  mockOnline.mockResolvedValue(false);
  await confirm('Eliminar cuenta y negocio');
  await screen.findByText('Sin conexión. Tu cuenta no se eliminó.');
  expect(posts()).toHaveLength(3);
  expect(mockSecure.size).toBe(0);
  expect(cleared).toEqual([]);
});

test.each([
  ['a lost connection', () => err({ code: 'NETWORK_ERROR', message: 'offline' })],
  ['a server error', () => refusal(503)],
  ['a closed session', () => err({ code: 'UNAUTHENTICATED', message: 'closed' })],
])('a lost answer offers only Comprobar and never repeats the deletion (%s)', async (_, answer) => {
  confirmation = answer;
  const first = open();
  await confirm();
  await screen.findByText('No sabemos si tu cuenta se eliminó.');
  expect(screen.getAllByRole('button')).toHaveLength(1);

  // Leaving the screen and coming back keeps the confirmation blocked.
  first.unmount();
  open();
  await check();
  await screen.findByLabelText('Tu contraseña *');
  expect(mockSecure.size).toBe(0);
  expect(cleared).toEqual([]);

  await confirm();
  exists = false;
  await check();
  await screen.findByText('Tu cuenta fue eliminada.');
  expect(cleared).toContain('session');
  expect(posts()).toHaveLength(2);
});

test('an account that no longer exists shows the confirmation when confirming and the sign-in screen when loading', async () => {
  preview = business;
  confirmation = () => refusal(410);
  const confirming = open();
  await confirm('Eliminar cuenta y negocio');
  // Confirmed as an account, whatever was asked.
  await screen.findByText('Tu cuenta fue eliminada.');
  expect(cleared).toContain('chats');
  confirming.unmount();

  cleared = [];
  preview = null;
  open();
  await screen.findByText('Sign-in screen');
  expect(cleared).toEqual([]);
});

test('opens the policy, and says so when it cannot', async () => {
  process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL = 'https://yoyos.lat/privacidad';
  const opened = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  render(<PrivacyPolicyButton />);
  const press = () => act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Política de privacidad' })); });
  await press();
  expect(opened).toHaveBeenCalledWith('https://yoyos.lat/privacidad');
  mockOnline.mockResolvedValue(false);
  await press();
  expect(screen.getByText(/No se pudo abrir la política/)).toBeTruthy();
  expect(opened).toHaveBeenCalledTimes(1);
  mockOnline.mockResolvedValue(true);
  opened.mockRejectedValue(new Error('no browser'));
  await press();
  expect(screen.getByText(/No se pudo abrir la política/)).toBeTruthy();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((done) => { resolve = done; }), resolve };
}

test('leaving while the deletion is being sent and coming back still clears the phone', async () => {
  const answer = deferred<unknown>();
  confirmation = () => answer.promise;
  const composed = operations();
  const view = open(composed);
  await confirm();
  // Left and opened again under the same access, while core has not committed yet.
  view.rerender(<AccessProvider operations={composed}><Text>Elsewhere</Text></AccessProvider>);
  view.rerender(<AccessProvider operations={composed}><Gate person={{ companyId: 'c1' }} /></AccessProvider>);
  await screen.findByText('Cargando tu cuenta…');
  expect(screen.queryByRole('button', { name: 'Comprobar' })).toBeNull();
  await act(async () => { answer.resolve(ok({ deleted: 'membership' })); });
  await screen.findByText('Tu cuenta fue eliminada.');
  expect(cleared).toContain('session');
});

test('a confirmed deletion never stays on Eliminando when the access cannot be read', async () => {
  const composed = {
    ...operations(), clearDeletedAccount: async () => null,
  };
  composed.refreshAccess.mockImplementation(async () => err({ code: 'NETWORK_ERROR', message: 'offline' } as never));
  open(composed);
  await confirm();
  await screen.findByRole('button', { name: 'Comprobar' });
  expect(screen.queryByText('Eliminando…')).toBeNull();
});

test('an empty invitations answer keeps the deletion screen and the typed password', async () => {
  const invitations = deferred<Invitations>();
  mockInvitations.mockImplementation(() => invitations.promise);
  access = { status: 'company_required', user: { id: 'u1', name: 'Ana', companyId: null }, company: null };
  preview = { scope: 'account', email };
  render(<AccessProvider operations={operations()}><Form /></AccessProvider>);
  fireEvent.press(await screen.findByRole('button', { name: 'Eliminar mi cuenta' }));
  fireEvent.changeText(await screen.findByLabelText('Tu contraseña *'), 'secret');
  await act(async () => { invitations.resolve(noInvitations); });
  expect(screen.getByLabelText('Tu contraseña *').props.value).toBe('secret');
});

test('Android back closes the in-place deletion screen, except while the deletion is being sent', async () => {
  const handlers = new Set<() => unknown>();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, handler) => {
    const press = () => handler({} as never);
    handlers.add(press);
    return { remove: () => { handlers.delete(press); } };
  });
  const back = async () => {
    let handled = false;
    await act(async () => { handled = [...handlers].some((handler) => handler() === true); });
    return handled;
  };
  access = { status: 'company_required', user: { id: 'u1', name: 'Ana', companyId: null }, company: null };
  preview = { scope: 'account', email };
  const answer = deferred<unknown>();
  confirmation = () => answer.promise;
  render(<AccessProvider operations={operations()}><Form /></AccessProvider>);
  const enter = async () => fireEvent.press(await screen.findByRole('button', { name: 'Eliminar mi cuenta' }));
  await enter();
  await screen.findByLabelText('Tu contraseña *');
  expect(await back()).toBe(true);
  expect(screen.queryByLabelText('Tu contraseña *')).toBeNull();
  await enter();
  await confirm();
  expect(await back()).toBe(true);
  expect(screen.getByRole('button', { name: 'Eliminando…' })).toBeTruthy();
  // Answered, so that no later test waits on this request.
  await act(async () => { answer.resolve(refusal(422)); });
});

test.each([
  ['es', 'Tu contraseña *', 'Eliminar mi cuenta', 'Comprobar', /^Sin conexión/],
  ['pt-BR', 'Sua senha *', 'Excluir minha conta', 'Verificar', /^Sem conexão/],
] as const)('Comprobar without connection says why nothing changed (%s)', async (language, field, button, checking, reason) => {
  await i18n.changeLanguage(language);
  confirmation = () => refusal(503);
  open({ ...operations() });
  fireEvent.changeText(await screen.findByLabelText(field), 'secret');
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: button })); });
  jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
  mockOnline.mockResolvedValue(false);
  const press = await screen.findByRole('button', { name: checking });
  await act(async () => { fireEvent.press(press); });
  expect(screen.getByText(reason)).toBeTruthy();
  expect(screen.getByRole('button', { name: checking })).toBeTruthy();
});
