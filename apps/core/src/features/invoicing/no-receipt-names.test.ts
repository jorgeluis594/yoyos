import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Scoped to what the invoicing feature owns: its folder, the orders files of the lock, the invoicing routes, the schema and the mobile contract.
const scopes = ["src/features/invoicing", "src/features/orders/presentation/sale-document-text.ts", "src/features/orders/domain/order-state-machine.ts",
  "src/features/orders/infrastructure/order-repository.ts", "src/composition", "app/routes/order-sale-documents.ts", "app/routes/order-sale-documents-check.ts", "app/routes/order-sale-documents-file.ts", "app/routes/invoicing-settings.tsx", "app/routes/invoicing-disabled.test.ts", "app/routes.ts", "prisma/schema.prisma", "../../shared/contracts/orders.ts"];
// Applied migrations are never renamed, and the tests that target them by name keep the names they target; the payment proof (the buyer's image) keeps its own names.
const targetsOldNames = (file: string) => /receipt-own-pdf-migration\.integration\.test\.ts$|sale-document-rename-migration\.integration\.test\.ts$|no-receipt-names\.test\.ts$/.test(file);
const paymentProof = /receiptImage\w*|receiptUrls?\w*|viewReceipt\w*|receiptTitle|receiptSubtitle|receiptClose|receiptAlt|receiptLoadFailed|receiptRetry|receiptHint|RECEIPT_NOT_FOUND|receipt_own_pdf_and_delivery|ReceiptText|sentReceipts/g;

test("no invoicing identifier, file, table, event, job, log event or i18n key keeps the receipt name", () => {
  const files = execFileSync("git", ["ls-files", "--", ...scopes], { encoding: "utf8" }).split("\n").filter((file) => file && !targetsOldNames(file));
  expect(files.length).toBeGreaterThan(100);
  const found: string[] = [];
  for (const file of files) {
    if (/receipt/i.test(file.replaceAll("receipt-own-pdf", ""))) found.push(`${file} (name)`);
    if (/\.(png|jpg|ttf|woff2?)$/.test(file)) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, index) => { if (/receipt/i.test(line.replace(paymentProof, ""))) found.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`); });
  }
  expect(found).toEqual([]);
});
