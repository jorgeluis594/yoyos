import i18n from '@mobile/i18n';
import { productErrors, rowErrors } from '@mobile/features/products/presentation/product-form-state';

test('server field errors use translated field labels', async () => {
  await i18n.changeLanguage('pt-BR');
  try {
    expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ field: 'salePrice', reason: 'INVALID' }] }))
      .toEqual({ salePrice: 'Confira o campo Preço de venda.' });
  } finally {
    await i18n.changeLanguage('es');
  }
});

test('option and combination issues and the new conflict codes read as generic messages', () => {
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [
    { scope: 'product', field: 'options', reason: 'TOO_MANY_OPTIONS' }, { scope: 'newVariant', index: 0, field: 'values', reason: 'INVALID_COMBINATION' },
  ] })).toEqual({ form: 'Revisa los datos del producto.' });
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ scope: 'newVariant', index: 1, field: 'sku', reason: 'DUPLICATE_SKU' }] }))
    .toEqual({ sku: 'Este SKU ya está en uso.' });
  for (const code of ['ID_CONFLICT', 'DUPLICATE_COMBINATION', 'VARIANT_HAS_ORDERS']) expect(productErrors({ code })).toEqual({ form: 'Revisa los datos del producto.' });
});

test('a stale save keeps the form and offers to reload the product', () => {
  expect(productErrors({ code: 'PRODUCT_CHANGED' })).toEqual({ form: 'Este producto cambió desde que lo abriste. Recarga el producto para ver los cambios.' });
});

test('rowErrors marks a row whose price is not above its first tier, and a nested volumePrices issue is a volume refusal', () => {
  const row = { ref: 'r1', id: null, salePrice: 7, purchasePrice: null, stock: 1, sku: null, status: 'active', combination: {}, volumePrices: [{ minQuantity: 10, unitPrice: 8 }], hasOrders: false, original: null };
  const draft = { options: [], rows: [row], base: row, saved: false, removed: [] } as never;
  expect(rowErrors(draft, 'PEN')).toEqual({ r1: expect.stringContaining('8.00') });
  const nested = { code: 'INVALID_INPUT', issues: [{ field: 'variants.0.volumePrices.0.unitPrice', reason: 'INVALID_TYPE' }] };
  expect(productErrors(nested).volumePrices).toBeTruthy();
  expect(productErrors(nested, true)).toEqual({ form: 'Revisa los datos del producto.' });
});

test('category rejections read under the chips and never as the generic review message', async () => {
  await i18n.changeLanguage('es');
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ field: 'categories', reason: 'TOO_MANY_CATEGORIES' }] }))
    .toEqual({ categories: 'Llegaste al máximo de 10 categorías.' });
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ field: 'categories', reason: 'CATEGORY_LIMIT_REACHED' }] }))
    .toEqual({ categories: 'Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna desde la web en Productos › Gestionar categorías.' });
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ field: 'categories', reason: 'INVALID_NAME' }] }))
    .toEqual({ categories: 'Revisa las categorías del producto.' });
  expect(productErrors({ code: 'INVALID_INPUT', issues: [{ field: 'categories.0.name', reason: 'TOO_LONG' }] }))
    .toEqual({ categories: 'Revisa las categorías del producto.' });
  await i18n.changeLanguage('pt-BR');
  expect(productErrors({ code: 'VALIDATION_ERROR', issues: [{ field: 'categories', reason: 'TOO_MANY_CATEGORIES' }] }))
    .toEqual({ categories: 'Você chegou ao máximo de 10 categorias.' });
  await i18n.changeLanguage('es');
});
