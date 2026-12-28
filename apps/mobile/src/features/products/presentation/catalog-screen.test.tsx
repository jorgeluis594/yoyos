import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import { ok } from '@shared/functional';
import CatalogScreen from '@mobile/features/products/presentation/catalog-screen';
import i18n from '@mobile/i18n';

const mockPush = jest.fn();
const mockLoadProducts = jest.fn();
const mockShowPicker = jest.fn();
let mockCanDispatch = true;
jest.mock('@mobile/features/users/ui-composition', () => ({ useCan: (permission: string) => permission !== 'orders.dispatch' || mockCanDispatch }));
// Branches off: every screen is the one of a business with one warehouse.
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => ({ useWorkplaces: () => ({
  state: { status: "ready", workplaces: { enabled: false, branches: [], warehouses: [{ id: "w1", name: "Principal" }] } }, refresh: jest.fn(),
}) }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('@mobile/features/products/composition', () => ({ products: { loadProducts: (...args: unknown[]) => mockLoadProducts(...args) } }));
jest.mock('@mobile/features/users/presentation/access-provider', () => ({
  useAccess: () => ({ state: { status: 'ready', permissions: jest.requireActual('@mobile/features/users/application/permissions.fixture').adminPermissions, company: { name: 'Mi tienda' } } }),
}));
jest.mock('@mobile/features/printing/presentation/print-provider', () => ({ usePrint: () => ({ showPrinterPicker: mockShowPicker }) }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));

const originalPlatform = Platform.OS;
beforeEach(() => { jest.clearAllMocks(); mockCanDispatch = true; });
afterEach(() => { Platform.OS = originalPlatform; });

test('creation remains available with an empty catalog and without search results', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Aún no hay productos');
  fireEvent.press(screen.getByRole('button', { name: 'Agregar producto' }));
  expect(mockPush).toHaveBeenCalledWith('/products/new');

  fireEvent.changeText(screen.getByLabelText('Buscar productos'), 'camisa');
  await screen.findByText('Sin resultados');
  expect(screen.getByRole('button', { name: 'Agregar producto' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Borrar texto de búsqueda' })).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
  await screen.findByText('Aún no hay productos');
  expect(screen.getByLabelText('Buscar productos').props.value).toBe('');
});

const product = { id: 'product-1', name: 'Camisa de algodón de manga larga', sku: 'CAM-01', variantCount: 1, stock: 12, hidden: false, price: { amount: 59.9, currency: 'PEN' }, priceFrom: false };

test('product rows expose price, SKU and stock and open the product', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [
    product,
    { ...product, id: 'product-2', name: 'Casaca denim', sku: undefined, variantCount: 3, stock: 0, priceFrom: true, photo: { id: 'image-1', url: 'https://cdn.example/casaca.webp' } },
  ], total: 2 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Camisa de algodón de manga larga');
  expect(screen.getByText('2 productos')).toBeTruthy();
  expect(screen.getByText('12 en stock · SKU CAM-01')).toBeTruthy();
  expect(screen.getByText('Agotado')).toBeTruthy();
  expect(screen.getByText(/3 variantes/)).toBeTruthy();
  expect(screen.getByText('desde')).toBeTruthy();
  expect(screen.getAllByText(/59[.,]90/)).toHaveLength(2);
  fireEvent.press(screen.getByRole('button', { name: /Camisa de algodón/ }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/products/product-1'));
});

test('catalog translates empty state and search to Portuguese', async () => {
  await i18n.changeLanguage('pt-BR');
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  try {
    const screen = render(<CatalogScreen />);
    await screen.findByText('Ainda não há produtos');
    expect(screen.getByRole('button', { name: 'Adicionar produto' })).toBeTruthy();
    expect(screen.getByLabelText('Buscar produtos')).toBeTruthy();
    screen.unmount();
  } finally {
    await i18n.changeLanguage('es');
  }
});

test('stock filters reload the catalog and explain empty filtered results', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [product], total: 1 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Camisa de algodón de manga larga');
  expect(mockLoadProducts).toHaveBeenLastCalledWith({ page: 1, pageSize: 20 });

  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  fireEvent.press(screen.getByRole('button', { name: 'Agotados' }));
  await screen.findByText('No hay productos con este filtro');
  expect(mockLoadProducts).toHaveBeenLastCalledWith({ stock: 'sold_out', page: 1, pageSize: 20 });
  expect(screen.getByRole('button', { name: 'Agotados' }).props.accessibilityState).toMatchObject({ selected: true });

  mockLoadProducts.mockResolvedValue(ok({ items: [product], total: 1 }));
  fireEvent.press(screen.getByRole('button', { name: 'Ver todos' }));
  await screen.findByText('Camisa de algodón de manga larga');
  expect(screen.getByText('1 producto')).toBeTruthy();
});

test('search combined with a stock filter offers clearing both when nothing matches', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Aún no hay productos');
  fireEvent.press(screen.getByRole('button', { name: 'Agotados' }));
  fireEvent.changeText(screen.getByLabelText('Buscar productos'), 'camisa');
  await screen.findByText('Sin resultados con esta búsqueda y filtro');
  expect(mockLoadProducts).toHaveBeenLastCalledWith({ search: 'camisa', stock: 'sold_out', page: 1, pageSize: 20 });
  expect(screen.queryByRole('button', { name: 'Limpiar búsqueda' })).toBeNull();

  fireEvent.press(screen.getByRole('button', { name: 'Limpiar filtros' }));
  await screen.findByText('Aún no hay productos');
  expect(mockLoadProducts).toHaveBeenLastCalledWith({ page: 1, pageSize: 20 });
  expect(screen.getByLabelText('Buscar productos').props.value).toBe('');
  expect(screen.getByRole('button', { name: 'Todos' }).props.accessibilityState).toMatchObject({ selected: true });
});

test('a filter change clears a pull-to-refresh it supersedes', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [product], total: 1 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Camisa de algodón de manga larga');
  const list = () => screen.UNSAFE_getByType(FlatList);

  mockLoadProducts.mockReturnValueOnce(new Promise(() => undefined));
  act(() => { list().props.refreshControl.props.onRefresh(); });
  expect(list().props.refreshControl.props.refreshing).toBe(true);

  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  fireEvent.press(screen.getByRole('button', { name: 'Agotados' }));
  await screen.findByText('No hay productos con este filtro');
  expect(list().props.refreshControl.props.refreshing).toBe(false);
});

test('rows with several variants show the shared variant count', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [{ ...product, variantCount: 2 }], total: 1 }));
  const screen = render(<CatalogScreen />);
  expect(await screen.findByText('12 en stock · 2 variantes')).toBeTruthy();
});

test('a product without active variants shows Sin variantes activas instead of a price', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [{ ...product, variantCount: 2, activeVariantCount: 0, price: null, stock: 0 }], total: 1, page: 1, pageSize: 20 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Sin variantes activas');
  expect(screen.queryByText('—')).toBeNull();
});

test('the seller product list shows the dashed placeholder for a product without photos', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [
    product,
    { ...product, id: 'product-2', name: 'Casaca denim', photo: { id: 'image-1', url: 'https://cdn.example/casaca.webp' } },
  ], total: 2 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Camisa de algodón de manga larga');
  expect(screen.UNSAFE_getAllByType(View).filter((view) => StyleSheet.flatten(view.props.style)?.borderStyle === 'dashed')).toHaveLength(1);
});

test('the list shows Oculto under the stock line for a hidden product only', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [{ ...product, hidden: true, variantCount: 2, activeVariantCount: 0, price: null, stock: 0 }, { ...product, id: 'product-2', name: 'Casaca denim' }], total: 2, page: 1, pageSize: 20 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Camisa de algodón de manga larga');
  expect(screen.getAllByText('Oculto')).toHaveLength(1);
  expect(screen.getByText('Sin variantes activas')).toBeTruthy();
});

test('the header opens the stock movements from an icon button named «Movimientos de stock»', async () => {
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Aún no hay productos');
  fireEvent.press(screen.getByRole('button', { name: 'Movimientos de stock' }));
  expect(mockPush).toHaveBeenCalledWith('/products/stock-movements');
});

test.each(['android', 'ios'] as const)('the printer icon opens the printer screen for who prints order labels on %s', async (os) => {
  Platform.OS = os;
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  const screen = render(<CatalogScreen />);
  await screen.findByText('Aún no hay productos');
  fireEvent.press(screen.getByRole('button', { name: 'Configurar impresora' }));
  expect(mockPush).toHaveBeenCalledWith('/label-printer');
  expect(mockShowPicker).not.toHaveBeenCalled();
});

test('a warehouse keeper chooses the printer of their Android phone and has no icon on iPhone', async () => {
  mockCanDispatch = false;
  Platform.OS = 'android';
  mockLoadProducts.mockResolvedValue(ok({ items: [], total: 0 }));
  const android = render(<CatalogScreen />);
  await android.findByText('Aún no hay productos');
  fireEvent.press(android.getByRole('button', { name: 'Configurar impresora' }));
  expect(mockShowPicker).toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
  android.unmount();

  Platform.OS = 'ios';
  const iphone = render(<CatalogScreen />);
  await iphone.findByText('Aún no hay productos');
  expect(iphone.queryByRole('button', { name: 'Configurar impresora' })).toBeNull();
});
