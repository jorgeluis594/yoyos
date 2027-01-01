import { describe, expect, test } from "vitest";
import { mentionsInvoice } from "./invoice-request-words";

describe("mentionsInvoice", () => {
  test.each(["con factura", "¿me pueden FACTURAR?", "porfa con fatura", "sin factura", "mi RUC es 20123456789", "te paso el cnpj", "mi razón social es Polos SAC",
    "emitem nota fiscal?", "es para mi empresa", "a nombre de la empresa"])("asks: %s", (text) => expect(mentionsInvoice(text)).toBe(true));

  test.each(["lo mando por empresa de envíos", "te envío el comprobante de pago", "20123456789", "mi dirección es Av. Lima 1", "razón no me falta", "rucula", ""])(
    "does not ask: %s", (text) => expect(mentionsInvoice(text)).toBe(false));
});
