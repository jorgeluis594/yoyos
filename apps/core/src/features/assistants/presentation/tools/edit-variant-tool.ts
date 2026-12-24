import { z } from "zod";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { RegisteredTool, ToolRun, ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import type { EditVariantAnswerSource, EditVariantRequest } from "@core/src/features/assistants/application/edit-variant-by-assistant";
import { placeName, unknownField } from "@core/src/features/assistants/presentation/tools/input-fields";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import type { Display } from "@core/src/features/assistants/domain/order-projection";
import {
  changeLines, currentValue, editVariantDescription, lastActiveVariantGoneNotice, sendAChange, sendOneReference, stockOnDeactivationNotice, unchangedLine,
  variantTitle, variantWithoutProduct, warehouseWithoutStock,
} from "@core/src/features/assistants/presentation/tools/edit-variant-texts";

const text = z.string();
const nullableText = text.nullable();

const amount = (field: string) => z.union([
  z.string({ error: `${field} debe ser un monto, por ejemplo 39.90.` }).trim().min(1, `${field} no puede estar vacío.`).max(30, `${field} admite como máximo 30 caracteres.`),
  z.number({ error: `${field} debe ser un monto, por ejemplo 39.90.` }),
], { error: `${field} debe ser un monto, por ejemplo 39.90.` });
const sku = (field: string) => z.string({ error: `${field} debe ser un texto.` }).trim().min(1, `${field} no puede estar vacío: para quitar el SKU envía null.`)
  .max(100, `${field} admite como máximo 100 caracteres.`);
const yesNo = (field: string) => z.enum(["sí", "si", "no"], { error: `${field} admite "sí" o "no".` });

const editVariantInput = z.strictObject({
  producto: z.string({ error: "producto debe ser un texto." }).trim().min(1, "producto no puede estar vacío.").max(100, "producto admite como máximo 100 caracteres.").optional(),
  variante: z.string({ error: "variante debe ser un texto." }).trim().min(1, "variante no puede estar vacío.").max(200, "variante admite como máximo 200 caracteres.").optional(),
  sku: sku("sku").optional(),
  precio: amount("precio").optional(),
  precio_compra: amount("precio_compra").nullable().optional(),
  nuevo_sku: sku("nuevo_sku").nullable().optional(),
  stock: z.number({ error: "stock debe ser un número entero de 0 o más." }).int("stock debe ser un número entero de 0 o más.").min(0, "stock debe ser un número entero de 0 o más.").optional(),
  activa: yesNo("activa").optional(),
  almacen: placeName("almacen").optional(),
}, unknownField)
  .refine((input) => (input.producto === undefined) !== (input.sku === undefined), sendOneReference)
  .refine((input) => input.variante === undefined || input.producto !== undefined, variantWithoutProduct)
  .refine((input) => input.almacen === undefined || input.stock !== undefined, warehouseWithoutStock)
  .refine((input) => input.precio !== undefined || input.precio_compra !== undefined || input.nuevo_sku !== undefined || input.stock !== undefined || input.activa !== undefined, sendAChange);

const editVariantOutput = z.strictObject({
  resumen: z.array(text).readonly(),
  producto: z.strictObject({ id: text, nombre: text, enlace_yoyos: text, enlace_cliente: nullableText }),
  avisos: z.array(text).readonly(),
});

export type EditVariantInput = z.output<typeof editVariantInput>;
export type EditVariantOutput = z.output<typeof editVariantOutput>;

/** What the tool needs of the write; `src/composition/assistant-edit-variant-capabilities.ts` binds it. Refusals come back as tool errors worded there. */
export type EditVariantToolDependencies = Readonly<{
  appLink: (productId: string) => string;
  /** `warehouse`: the warehouse the stock was counted in, in a store that uses warehouses. */
  edit: (request: EditVariantRequest, access: AssistantAccess) => Promise<Result<EditVariantAnswerSource & Readonly<{ warehouse?: string }>, ToolRunError>>;
}>;

function requestOf(input: EditVariantInput): EditVariantRequest {
  const ref: EditVariantRequest["ref"] = input.sku !== undefined
    ? { kind: "sku", sku: input.sku }
    : { kind: "combination", productId: input.producto!, combination: input.variante ?? null };
  return {
    ref,
    ...input.almacen === undefined ? {} : { warehouse: input.almacen },
    changes: {
      ...input.precio === undefined ? {} : { price: input.precio },
      ...input.precio_compra === undefined ? {} : { purchasePrice: input.precio_compra },
      ...input.nuevo_sku === undefined ? {} : { newSku: input.nuevo_sku },
      ...input.stock === undefined ? {} : { stock: input.stock },
      ...input.activa === undefined ? {} : { active: input.activa !== "no" },
    },
  };
}

const sentFields = (input: EditVariantInput) => [
  ...input.precio === undefined ? [] : ["price" as const],
  ...input.precio_compra === undefined ? [] : ["purchasePrice" as const],
  ...input.nuevo_sku === undefined ? [] : ["newSku" as const],
  ...input.stock === undefined ? [] : ["stock" as const],
  ...input.activa === undefined ? [] : ["active" as const],
];

export type EditVariantToolOptions = Readonly<{ display?: Display }>;

export function createEditVariantTool(deps: EditVariantToolDependencies, options: EditVariantToolOptions = {}): RegisteredTool<EditVariantInput, EditVariantOutput> {
  const display = options.display ?? defaultDisplay;
  const money = (cents: number, currency: string) => display.money({ amount: cents / 100, currency });

  return {
    name: "editar_variante", title: "Editar variante", description: editVariantDescription, inputSchema: editVariantInput, outputSchema: editVariantOutput,
    sampleOutputs: [sampleOutput()],
    async run(input, access): Promise<ToolRun<EditVariantOutput>> {
      const edited = await deps.edit(requestOf(input), access);
      if (!edited.success) return edited;
      const { product, before, after, changed, warehouse } = edited.data;
      const title = variantTitle(product, after);
      const resumen = changed ? changeLines(title, before, after, money, warehouse)
        : [unchangedLine(product.hasOptions ? after.label : product.name, sentFields(input).map((field) => currentValue(field, after, money, warehouse)))];
      const inStock = edited.data.unitsInAllWarehouses ?? after.stock;
      const avisos = [
        ...changed && before.active && !after.active && inStock > 0 ? [stockOnDeactivationNotice(inStock)] : [],
        ...edited.data.lastActiveVariantGone === null ? [] : [lastActiveVariantGoneNotice(product.name, edited.data.lastActiveVariantGone)],
      ];
      return ok({
        output: { resumen, producto: { id: product.id, nombre: product.name, enlace_yoyos: deps.appLink(product.id), enlace_cliente: edited.data.customerLink }, avisos },
        empty: false,
      });
    },
  };
}

/** The worst case the validator checks: every field changed, both notices, names and values at their maximum length. */
function sampleOutput(): EditVariantOutput {
  const name = "N".repeat(200);
  const label = `${"A".repeat(30)}: ${"B".repeat(30)} / ${"C".repeat(30)}: ${"D".repeat(30)} / ${"E".repeat(30)}: ${"F".repeat(30)}`;
  const title = `${name} ${label}`;
  return {
    resumen: [
      `${title}: precio S/ 999,999,999.99 → S/ 999,999,999.99.`, `${title}: precio de compra S/ 999,999,999.99 → sin precio de compra.`,
      `${title}: SKU ${"S".repeat(100)} → sin SKU.`, `${title}: stock 999999999 → 0.`, `${title}: a la venta → desactivada.`,
    ],
    producto: {
      id: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0003", nombre: name, enlace_yoyos: `https://app.yoyos.example/products/6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0003`, enlace_cliente: null,
    },
    avisos: [stockOnDeactivationNotice(999_999_999), lastActiveVariantGoneNotice(name, "sale_and_catalog")],
  };
}
