import { z } from "zod";
import type { StageVersion } from "@core/src/features/orders/infrastructure/reader/runtime/stage-version";
import { invoiceRequestReadings, type IntentReading, type InvoiceRequestReading, type ReadingInput } from "@core/src/features/orders/domain/reader/readings";

export const invoiceRequestBlockVersion = "invoice-request-v1";

const invoiceRequestSchema = z.strictObject({
  invoiceRequested: z.enum(invoiceRequestReadings).describe("Whether the buyer asks for their purchase to be billed to a business, with a factura."),
});

const invoiceRequestJson = (() => {
  const schema = z.toJSONSchema(invoiceRequestSchema, { target: "draft-7" }) as { properties: Record<string, unknown>; required: string[] };
  return { properties: schema.properties, required: schema.required };
})();

export const invoiceRequestInstructions = `Whether the buyer asks for a factura
A factura is the tax invoice made out to a business, with its RUC; a boleta is the one made out to a person. Besides your answer above, say whether the buyer's current message asks for a factura for their purchase. It never changes the outcome or the requests: asking for a factura is not a request and does not say that the order is complete.
- yes: they ask for a factura or for the purchase to be billed to a company, such as «¿me das factura?», «que salga a nombre de mi empresa», «preciso da nota fiscal com o CNPJ», give a RUC for it, or answer yes to the shop's question whether they need a factura.
- unsure: they could be asking for it but it is not clear, such as «necesito un comprobante para sustentar el gasto».
- no: anything else. Asking for a boleta, sending or asking about a payment capture, or asking for a photo or a receipt of the shipment does not ask for a factura.`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The block read apart from the order part; anything invalid is doubtful and never fails the reading. */
function parseInvoiceRequest(answer: Readonly<Record<string, unknown>>): InvoiceRequestReading {
  const parsed = invoiceRequestSchema.safeParse({ invoiceRequested: answer.invoiceRequested });
  return parsed.success ? parsed.data.invoiceRequested : "unsure";
}

/** The base version with the block appended to its instructions, schema and answer; its order wording and its parser stay as they are. */
export function withInvoiceRequest(base: StageVersion<ReadingInput, IntentReading>): StageVersion<ReadingInput, IntentReading> {
  const schema = base.jsonSchema as { properties: Record<string, unknown>; required: readonly string[] };
  return {
    ...base,
    version: `${base.version}+${invoiceRequestBlockVersion}`,
    instructions: `${base.instructions}\n\n${invoiceRequestInstructions}`,
    jsonSchema: { ...base.jsonSchema, properties: { ...schema.properties, ...invoiceRequestJson.properties }, required: [...schema.required, ...invoiceRequestJson.required] },
    parse: (answer, input) => {
      if (!isRecord(answer)) return base.parse(answer, input);
      const order = Object.fromEntries(Object.entries(answer).filter(([field]) => field !== "invoiceRequested"));
      const parsed = base.parse(order, input);
      return parsed.success ? { success: true, data: { ...parsed.data, invoiceRequested: parseInvoiceRequest(answer) } } : parsed;
    },
    insteadFor: undefined,
  };
}
