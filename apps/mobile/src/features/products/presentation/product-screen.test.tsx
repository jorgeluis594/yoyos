import { render, screen } from '@testing-library/react-native';
import { ok } from '@shared/functional';
import '@mobile/i18n';
import type { Product } from '../domain/product';
import ProductScreen from './product-screen';
import { sellerPermissions } from '@mobile/features/users/application/permissions.fixture';

const mockLoad = jest.fn();
// Branches off: every screen is the one of a business with one warehouse.
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [{ id: "w1", name: "Principal" }] } }, refresh: jest.fn(),
}) }));
jest.mock('@mobile/features/products/composition', () => ({ products: { loadProduct: (id: string) => mockLoad(id) } }));
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ productId: 'p1' }),
  useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() }),
  useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('@mobile/features/printing/presentation/print-provider', () => ({ usePrint: () => ({ startAttempt: jest.fn() }) }));
jest.mock('@mobile/features/printing/composition', () => ({ makeCopyCount: jest.fn() }));
jest.mock('./product-management-screen', () => () => null);
jest.mock('@mobile/features/users/presentation/access-provider', () => ({ useAccess: () => ({ state: { status: 'ready', permissions: jest.requireActual('@mobile/features/users/application/permissions.fixture').sellerPermissions } }) }));

const product = {
  id: 'p1', name: 'Polo', description: 'Algodón', currency: 'PEN', photos: [{ id: 'i1', url: 'https://images.example/1.jpg' }], structureVersion: 1,
  hidden: true, categories: [{ id: 'c1', name: 'Polos' }], options: [],
  variants: [{ id: 'v1', qrCode: 'q', combination: [], sku: 'POLO-S', salePrice: { amount: 35, currency: 'PEN' }, purchasePrice: { amount: 18, currency: 'PEN' },
    volumePrices: [{ minQuantity: 3, unitPrice: { amount: 30, currency: 'PEN' } }], stock: 4, status: 'active', hasOrders: false, photoId: null }],
} as unknown as Product;

test("the seller's product screen is read-only and has no cost", async () => {
  expect(sellerPermissions).not.toContain('products.manage');
  mockLoad.mockResolvedValue(ok(product));
  render(<ProductScreen />);
  await screen.findByText('Polo');
  for (const text of ['Algodón', 'Polos', 'Oculto', 'SKU POLO-S', 'Stock: 4']) expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(/35\.00/)).toBeTruthy();
  expect(screen.getByText(/Desde 3 unidades/)).toBeTruthy();
  expect(screen.getByLabelText('Imprimir etiqueta')).toBeTruthy();
  expect(screen.queryByText(/18\.00/)).toBeNull();
  expect(screen.queryByText(/compra|Costo/i)).toBeNull();
  expect(screen.queryByLabelText('Guardar')).toBeNull();
});
