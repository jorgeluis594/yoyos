import type pg from "pg";
import type { DocumentBody } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";

/** The fake provider as much as this fixture needs: where it serves files and the documents it registered. */
type FakeProvider = Readonly<{ url: string; documents: Map<string, DocumentBody> }>;

/**
 * Test-only fixture of the invoicing integration tests: a document stored `queued` that the provider already accepted, as the background send (a later task) leaves it.
 * It registers the document in the fake provider and writes the issued row with the provider record, the tax authority «pending» answer and the order lock.
 */
export async function settleAsIssued(admin: pg.Client, fake: FakeProvider, saleDocumentId: string, options: Readonly<{ pdfSource?: "own" | "provider" }> = {}): Promise<void> {
  const { rows } = await admin.query<{ orderId: string; series: string; number: string; totalAmount: string; requestedAt: Date }>(
    `SELECT "orderId", series, number, "totalAmount", "requestedAt" FROM "SaleDocument" WHERE id = $1`, [saleDocumentId]);
  const row = rows[0];
  if (!row) throw new Error("The submission is not stored");
  const id = `${row.series}-${row.number}`;
  fake.documents.set(id, { serie: row.series, numero: String(row.number), items: [{ cantidad: 1, precio_unitario: Number(row.totalAmount) }], totales: { total_venta: Number(row.totalAmount) } });
  const origin = new URL(fake.url).origin;
  const provider = { filename: `20601234567-03-${id}`, hash: `hash-${id}`, qr: `qr-${id}`, amountInWords: null, files: { pdf: `${origin}/files/${id}.pdf`, xml: `${origin}/files/${id}.xml`, cdr: null } };
  const issuedAt = new Date(row.requestedAt.getTime() + 5_000);
  await admin.query(`UPDATE "TaxSubmission" SET status = 'issued', "issuedAt" = $2, "lastSentAt" = $3, provider = $4, "taxAuthorityStatus" = 'pending', "taxAuthorityCode" = '01',
    "taxAuthorityDescription" = 'REGISTRADO', "nextCheckAt" = $5, "checkClaimedUntil" = NULL WHERE "saleDocumentId" = $1`,
  [saleDocumentId, issuedAt, row.requestedAt, provider, new Date(issuedAt.getTime() + 5 * 60_000)]);
  await admin.query(`UPDATE "SaleDocument" SET "pdfSource" = $2 WHERE id = $1`, [saleDocumentId, options.pdfSource ?? "provider"]);
  await admin.query(`UPDATE "Order" SET "taxSubmissionLock" = $2 WHERE id = $1`, [row.orderId, { saleDocumentId, status: "issued" }]);
}
