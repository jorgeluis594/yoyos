import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { err, ok } from '@shared/functional';
import { ToastProvider } from '@mobile/components/ui/toast';
import { AccessProvider } from './access-provider';
import { AccessScreen } from './access-screen';

const mockList = jest.fn();
const mockJoin = jest.fn();
jest.mock('@mobile/composition/invitations', () => ({ invitations: { list: () => mockList(), join: (id: string) => mockJoin(id) } }));
jest.mock('@mobile/composition/account-deletion', () => ({ accountDeletion: {} }));
beforeEach(() => { mockList.mockReset(); mockJoin.mockReset(); });

const pending = { status: 'company_required' as const, user: { id: 'u', name: 'Ana', companyId: null }, company: null };
const invitation = (n: number, companyName: string) => ({ companyId: `00000000-0000-4000-8000-00000000000${n}`, companyName, role: 'seller' as const });
const listed = (...invitations: ReturnType<typeof invitation>[]) => ok({ email: 'ana@gmail.com', currentCompanyName: null, invitations });

function open() {
  const operations = {
    restoreSession: jest.fn(async () => ok(pending)),
    signIn: jest.fn(), register: jest.fn(), requestVerification: jest.fn(), requestPasswordReset: jest.fn(), completeCompany: jest.fn(),
    signOut: jest.fn(async () => ok({ remoteRevocation: 'unconfirmed' as const })),
    refreshAccess: jest.fn(async () => ok(pending)),
  };
  render(<ToastProvider><AccessProvider operations={operations}><AccessScreen /></AccessProvider></ToastProvider>);
  return operations;
}

test('an almacenero invitation shows its own role', async () => {
  mockList.mockResolvedValue(ok({ email: 'ana@gmail.com', currentCompanyName: null, invitations: [{ ...invitation(1, 'Kira Store'), role: 'warehouse_keeper' as const }] }));
  open();
  await screen.findByText('Kira Store te invitó como Almacenero');
  expect(screen.getByText('Ve los productos y ajusta el stock de sus almacenes. No ve ventas, clientes ni dinero.')).toBeTruthy();
});

test('invitations are checked before the company form', async () => {
  let answer: (value: unknown) => void = () => undefined;
  mockList.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  open();
  await screen.findByText('Revisando si tienes invitaciones…');
  expect(screen.queryByText('Completa tu empresa')).toBeNull();
  await act(async () => answer(listed()));
  expect(screen.getByText('Completa tu empresa')).toBeTruthy();
});

test('a failed check offers to retry and hides the form', async () => {
  mockList.mockResolvedValueOnce(err({ code: 'NETWORK_ERROR', message: 'offline' })).mockResolvedValue(listed(invitation(1, 'Kira Store')));
  open();
  await screen.findByText('No pudimos revisar si tienes invitaciones.');
  expect(screen.queryByText('Completa tu empresa')).toBeNull();
  expect(screen.queryByLabelText('Crear mi propia empresa')).toBeNull();
  fireEvent.press(screen.getByLabelText('Reintentar'));
  await screen.findByText('Kira Store te invitó como Vendedor');
});

test('several invitations are listed newest first', async () => {
  mockList.mockResolvedValue(listed(invitation(2, 'Moda Ana'), invitation(1, 'Kira Store')));
  mockJoin.mockResolvedValue(ok({ joined: true }));
  const operations = open();
  await screen.findByText('Moda Ana te invitó como Vendedor');
  expect(screen.getAllByRole('header').map((node) => [node.props.children].flat().join(''))).toEqual(['Moda Ana te invitó como Vendedor', 'Kira Store te invitó como Vendedor']);
  await act(async () => { fireEvent.press(screen.getByLabelText('Unirme a Kira Store')); });
  expect(mockJoin).toHaveBeenCalledWith(invitation(1, 'Kira Store').companyId);
  expect(operations.refreshAccess).toHaveBeenCalled();
});

test('an unavailable invitation says so and offers to create a company', async () => {
  mockList.mockResolvedValueOnce(listed(invitation(1, 'Kira Store'))).mockResolvedValue(listed());
  mockJoin.mockResolvedValue(err({ code: 'INVITATION_UNAVAILABLE', message: 'gone' }));
  open();
  const join = await screen.findByLabelText('Unirme');
  await act(async () => { fireEvent.press(join); });
  expect(screen.getByText('Esta invitación ya no está disponible. Pide que te la envíen de nuevo.')).toBeTruthy();
  expect(screen.queryByText('Kira Store te invitó como Vendedor')).toBeNull();
  expect(screen.getByLabelText('Crear mi propia empresa')).toBeTruthy();
});

test('creating my own company opens today\'s form', async () => {
  mockList.mockResolvedValue(listed(invitation(1, 'Kira Store')));
  open();
  fireEvent.press(await screen.findByLabelText('Crear mi propia empresa'));
  expect(screen.getByText('Completa tu empresa')).toBeTruthy();
  expect(screen.getByLabelText('Nombre de empresa *')).toBeTruthy();
});
