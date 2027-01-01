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

test("a mark and an amount need a finished operation or a number", () => {
  expect(read("Aceptamos Yape y Plin, Polo S/ 35.00")).toBeNull();
  expect(read("Operación exitosa\nBBVA\nS/ 35.00")).toEqual({ amount: pen(35), operationNumber: null, paidAt: null });
  expect(read("Constancia de transferencia\nInterbank\nS/ 35.00")).toEqual({ amount: pen(35), operationNumber: null, paidAt: null });
  expect(read("Te yapearon S/ 35.00")).toEqual({ amount: pen(35), operationNumber: null, paidAt: null });
});

test("a number that may continue is not read, so two payments are not taken as one", () => {
  for (const number of ["0034 5678", "0034 9999", "1234-5678", "0034 5678 05 ene. 2027"]) {
    expect(read(`¡Yapeaste!\nS/ 43\nNúmero de operación ${number}`)).toMatchObject({ amount: pen(43), operationNumber: null });
  }
  for (const after of ["05 ene. 2027", "5 de enero de 2027", "30/12/2026", "10:32"]) {
    expect(read(`Yape\nNúmero de operación 00345678\n${after}`)).toMatchObject({ operationNumber: "00345678" });
  }
});

test("reads the other labels of an operation number", () => {
  expect(read("Yape\nN.° de operación 555555")).toMatchObject({ operationNumber: "555555" });
  expect(read("Plin\nOperación N° 123456")).toMatchObject({ operationNumber: "123456" });
  expect(read("Plin\nOperación Nro. 123456")).toMatchObject({ operationNumber: "123456" });
});

test("a seller asking for the capture, with the price, is not a payment", () => {
  for (const text of ["Yape al 987 654 321\nEnvía tu constancia de pago\nS/ 35.00", "Plin S/ 35.00. Mándame la constancia de transferencia",
    "Yape S/ 35.00, cuando yapeaste me avisas", "Yape S/ 35.00. Envía la foto del pago realizado"]) expect(read(text)).toBeNull();
});
