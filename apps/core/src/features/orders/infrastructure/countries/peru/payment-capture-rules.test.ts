import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";
import { createImageTextReader } from "@core/src/shared/images/infrastructure/image-text-reader";
import { paymentCaptureOf } from "@core/src/features/orders/domain/payment-capture";
import { peruCaptureRules } from "@core/src/features/orders/infrastructure/countries/peru/payment-capture-rules";

const read = (text: string) => paymentCaptureOf(text, peruCaptureRules);
const pen = (amount: number) => ({ amount, currency: "PEN" });
// Made-up captures and product photos of the evals.
const image = (path: string) => readFile(fileURLToPath(new URL(`../../../../../../evals/fixtures/images/${path}`, import.meta.url)));
const reader = createImageTextReader({ timeoutMs: 60_000 });
afterAll(() => reader.close());

test("the text of a wallet capture is a payment and a product photo is not", async () => {
  const captureOf = async (path: string) => {
    const text = await reader.read(await image(path));
    if (!text.success) throw new Error(text.error.code);
    return read(text.data);
  };
  expect(await captureOf("non-product/yape-payment.jpg")).toEqual({ amount: pen(35), operationNumber: "YP-000318", paidAt: new Date("2026-10-23T14:41:00.000Z") });
  expect(await captureOf("non-product/plin-payment.jpg")).toEqual({ amount: pen(25), operationNumber: "PL-002471", paidAt: new Date("2026-10-23T14:41:00.000Z") });
  expect(await captureOf("catalog/gorra-trucker.jpg")).toBeNull();
}, 90_000);

test("reads the layouts of wallets and banks of Peru", () => {
  expect(read("¡Yapeaste!\nS/ 43\nRosa Díaz\n05 ene. 2027 - 3:20 p. m.")).toEqual({ amount: pen(43), operationNumber: null, paidAt: new Date("2027-01-05T20:20:00.000Z") });
  expect(read("¡Yapeaste!\nS/43.50\nDestino\nPlin\nNro. de operación\n123456")).toEqual({ amount: pen(43.5), operationNumber: "123456", paidAt: null });
  expect(read("BCP Constancia\nComisión S/ 0.00\nMonto S/. 1,200.50\nNúmero de operación: 00345678\n30/12/2026 10:32"))
    .toEqual({ amount: pen(1200.5), operationNumber: "00345678", paidAt: new Date("2026-12-30T15:32:00.000Z") });
  expect(read("Interbank\nCódigo de operación 7788991")).toEqual({ amount: null, operationNumber: "7788991", paidAt: null });
});

test("an amount without a wallet, or a wallet without amount and number, is not a payment", () => {
  expect(read("Polo básico negro\nS/ 35.00")).toBeNull();
  expect(read("Paga con Yape\nRosa Díaz\n987 654 321")).toBeNull();
  expect(read("Plin")).toBeNull();
  expect(read("Te yapeo si 2 polos están")).toBeNull();
});
