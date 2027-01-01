import { describe, expect, test } from "vitest";
import { mentionsInvoice } from "./invoice-request-words";

describe("mentionsInvoice", () => {
  test.each(["con factura", "¿me pueden FACTURAR?", "porfa con fatura", "sin factura", "mi RUC es 20123456789", "te paso el cnpj", "mi razón social es Polos SAC",
    "emitem nota fiscal?", "es para mi empresa", "a nombre de la empresa",
    "RUC20123456789", "CNPJ12345678000190", "R.U.C. 20123456789", "mi r.u.c", "C.N.P.J. 12.345.678/0001-90", "a razão social é Polos Ltda", "é para minha empresa", "no nome da empresa"])("asks: %s", (text) => expect(mentionsInvoice(text)).toBe(true));

  test.each(["lo mando por empresa de envíos", "te envío el comprobante de pago", "20123456789", "mi dirección es Av. Lima 1", "razón no me falta", "rucula", "la ruca", "qué truco", "ruc2x", "el nombre de mi calle", "minha casa", ""])(
    "does not ask: %s", (text) => expect(mentionsInvoice(text)).toBe(false));
});
