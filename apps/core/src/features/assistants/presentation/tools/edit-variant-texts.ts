import type { AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";

// The texts of editar_variante. Impersonal, factual voice (see product-writes-texts.ts): never first person, remedies as plain instructions.

export const editVariantDescription = [
  "Cambia una variante de un producto de la tienda: su precio de venta, su precio de compra, su SKU, su stock o si está a la venta. Úsala solo después de leer el producto con ver_producto, de mostrar al dueño cada cambio con su antes y su después y de recibir su sí.",
  "Indica la variante de una de dos formas: producto (el id que devuelve buscar_productos) más variante (su combinación con los valores separados por « / », en cualquier orden y sin distinguir mayúsculas ni tildes: «m / rojo» y «Rojo / M» son la misma; «Talla: M / Color: Rojo» cuando un valor está en dos opciones; no la envíes si el producto no tiene opciones), o sku (el SKU actual de la variante, solo para encontrarla).",
  "Envía al menos un cambio y solo los que el dueño pidió: precio y precio_compra (montos con hasta dos decimales en la moneda de la tienda), nuevo_sku (el SKU nuevo), stock (el conteo nuevo, no una suma; si la tienda usa almacenes, el de un solo almacén y no el total de la tienda) y activa («sí» o «no»; solo los productos con opciones tienen variantes que activar o desactivar).",
  "almacen: solo si la tienda usa almacenes, y solo junto con stock. El nombre del almacén cuyo conteo es stock. Si la tienda tiene varios y no lo envías, no se cambia nada y la respuesta los lista: pregunta al dueño cuál.",
  "Para borrar el precio de compra o el SKU envía null en precio_compra o nuevo_sku: ninguna palabra los borra. Repetir la misma llamada no cambia nada más.",
  "No cambia fotos, opciones, valores ni precios por volumen, y no borra variantes. Con almacenes, el «antes» del stock es el de ese almacén: compáralo con su cantidad en stock_por_almacen de ver_producto, 0 si no aparece, y nunca con el total. Si no es el que se mostró al dueño, una venta cambió el conteo mientras tanto: díselo.",
].join(" ");

export const variantAmbiguousMessage =
  "La variante nombra un valor que está en más de una opción. Indica la opción con «Opción: valor», por ejemplo «Talla: M / Color: Rojo».";

export const variantWithoutOptionsMessage =
  "Este producto no tiene variantes que desactivar. Para que tus clientes no lo vean, quítalo del catálogo con en_catalogo \"no\".";

export const sendOneReference = "Indica la variante con producto (y variante si el producto tiene opciones) o con sku, no con ambos.";
export const variantWithoutProduct = "variante necesita producto. Para buscar por SKU envía solo sku.";
export const sendAChange = "Envía al menos un cambio: precio, precio_compra, nuevo_sku, stock o activa.";
export const warehouseWithoutStock = "almacen solo se envía junto con stock.";
export const nothingChanged = "No se cambió nada.";

const inWarehouse = (warehouse: string | undefined) => (warehouse === undefined ? "" : ` en el almacén ${warehouse}`);

type Display = (cents: number, currency: string) => string;

/** «Blusa lino Rojo / M», or the product alone when it has no options. */
export const variantTitle = (product: Readonly<{ name: string; hasOptions: boolean }>, variant: AuditableVariant) =>
  product.hasOptions ? `${product.name} ${variant.label}` : product.name;

const units = (count: number) => `${count} ${count === 1 ? "unidad" : "unidades"}`;
const saleState = (active: boolean) => (active ? "a la venta" : "desactivada");

/** One line per changed field, «Blusa lino Rojo / M: stock 2 → 5.». */
export function changeLines(title: string, before: AuditableVariant, after: AuditableVariant, money: Display, warehouse?: string): string[] {
  const lines: string[] = [];
  const line = (text: string) => lines.push(`${title}: ${text}.`);
  if (before.salePriceCents !== after.salePriceCents) line(`precio ${money(before.salePriceCents, before.currency)} → ${money(after.salePriceCents, after.currency)}`);
  if (before.purchasePriceCents !== after.purchasePriceCents) {
    const shown = (cents: number | null, currency: string) => (cents === null ? "sin precio de compra" : money(cents, currency));
    line(`precio de compra ${shown(before.purchasePriceCents, before.currency)} → ${shown(after.purchasePriceCents, after.currency)}`);
  }
  if (before.sku !== after.sku) line(`SKU ${before.sku ?? "sin SKU"} → ${after.sku ?? "sin SKU"}`);
  if (before.stock !== after.stock) line(`stock${inWarehouse(warehouse)} ${before.stock} → ${after.stock}`);
  if (before.active !== after.active) line(`${saleState(before.active)} → ${saleState(after.active)}`);
  return lines;
}

/** «No había nada que cambiar: Rojo / M ya tenía stock 5 y precio S/ 59.90.» for the fields the call sent. */
export function unchangedLine(variantLabel: string, current: readonly string[]): string {
  return `No había nada que cambiar: ${variantLabel} ya tenía ${current.length <= 1 ? current.join("") : `${current.slice(0, -1).join(", ")} y ${current.at(-1)}`}.`;
}

/** The current value of one field the call sent, as «stock 5» after «ya tenía». */
export function currentValue(field: "price" | "purchasePrice" | "newSku" | "stock" | "active", variant: AuditableVariant, money: Display, warehouse?: string): string {
  switch (field) {
    case "price": return `precio ${money(variant.salePriceCents, variant.currency)}`;
    case "purchasePrice": return variant.purchasePriceCents === null ? "sin precio de compra" : `precio de compra ${money(variant.purchasePriceCents, variant.currency)}`;
    case "newSku": return variant.sku === null ? "sin SKU" : `SKU ${variant.sku}`;
    case "stock": return `stock ${variant.stock}${inWarehouse(warehouse)}`;
    case "active": return `estado ${saleState(variant.active)}`;
  }
}

export const stockOnDeactivationNotice = (count: number) => `Tiene ${units(count)} en stock.`;

export const lastActiveVariantGoneNotice = (productName: string, where: "sale_and_catalog" | "sale") =>
  `${productName} ya no tiene variantes a la venta: salió de Nueva venta${where === "sale_and_catalog" ? " y del catálogo" : ""}.`;
