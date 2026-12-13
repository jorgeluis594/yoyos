import { peruWalletNotifications } from "@mobile/features/payment-reader/infrastructure/countries/peru/wallet-notifications";
import { plinWithoutCode, whatsappMessage, yapeOldText, yapePromotional, yapeReceived } from "@mobile/features/payment-reader/infrastructure/countries/peru/wallet-notifications.fixtures";

const parse = peruWalletNotifications.parse;

test("reads the real Yape notification as a Yape of S/ 25.00 from the sender without code", () => {
  expect(parse(yapeReceived)).toEqual({
    success: true,
    data: {
      id: yapeReceived.id,
      provider: "yape",
      amount: { amount: 25, currency: "PEN" },
      senderName: "Lucía Quispe Mamani",
      code: null,
      occurredAt: new Date(yapeReceived.postedAt),
    },
  });
});

test("reads S/ 1 as 1.00, S/ 25.50 and S/ 1,250.00", () => {
  const amountOf = (raw: string) => parse({ ...yapeReceived, text: `Yape! Lucía Quispe Mamani te envió un pago por S/ ${raw}` });
  expect(amountOf("1")).toMatchObject({ success: true, data: { amount: { amount: 1 } } });
  expect(amountOf("25.50")).toMatchObject({ success: true, data: { amount: { amount: 25.5 } } });
  expect(amountOf("1,250.00")).toMatchObject({ success: true, data: { amount: { amount: 1250 } } });
});

test("keeps the asterisk of a cut sender", () => {
  const result = parse({ ...yapeReceived, text: "Yape! Lucía Quis* te envió un pago por S/ 25" });
  expect(result).toMatchObject({ success: true, data: { senderName: "Lucía Quis*", code: null } });
});

test("ignores the Yape text under another title", () => {
  expect(parse({ ...yapeReceived, title: "Yape" })).toEqual({ success: true, data: null });
});

test("no longer reads the provisional Yape text", () => {
  expect(parse(yapeOldText)).toEqual({ success: true, data: null });
});

test("keeps reading the provisional Plin texts", () => {
  expect(parse(plinWithoutCode)).toEqual({
    success: true,
    data: {
      id: plinWithoutCode.id,
      provider: "plin",
      amount: { amount: 48.5, currency: "PEN" },
      senderName: "Carlos Mend",
      code: null,
      occurredAt: new Date(plinWithoutCode.postedAt),
    },
  });
});

test("ignores a promotional notification of the Yape app", () => {
  expect(parse(yapePromotional)).toEqual({ success: true, data: null });
});

test("ignores a notification of a package outside the allowlist", () => {
  expect(parse(whatsappMessage)).toEqual({ success: true, data: null });
});

test("lists only the Yape, BCP, Interbank and BBVA packages", () => {
  expect([...peruWalletNotifications.packages].sort()).toEqual(
    ["com.bcp.bank.bcp", "com.bcp.innovacxion.yapeapp", "pe.com.bbva.net", "pe.com.interbank.mobilebanking"].sort(),
  );
});

test("reads thousands separators and a Plin notice from another bank package", () => {
  const result = parse({ ...plinWithoutCode, packageName: "pe.com.interbank.mobilebanking", text: "Plin: Recibiste S/1,250.50 de Ana Ruiz." });
  expect(result).toMatchObject({ success: true, data: { provider: "plin", amount: { amount: 1250.5 }, senderName: "Ana Ruiz" } });
});

test("a Yape notice from a bank package or a Plin notice from the Yape app is ignored", () => {
  expect(parse({ ...yapeReceived, packageName: "com.bcp.bank.bcp" })).toEqual({ success: true, data: null });
  expect(parse({ ...plinWithoutCode, packageName: "com.bcp.innovacxion.yapeapp" })).toEqual({ success: true, data: null });
});

test("fails with INVALID_AMOUNT when a payment text carries an amount that is not positive", () => {
  const result = parse({ ...yapeReceived, text: "Yape! Lucía Quispe Mamani te envió un pago por S/ 0.00" });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_AMOUNT" } });
});

test("fails with INVALID_SENDER when the sender is longer than core accepts", () => {
  const result = parse({ ...yapeReceived, text: `Yape! ${"A".repeat(121)} te envió un pago por S/ 5` });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_SENDER" } });
});

test("fails with INVALID_AMOUNT instead of reading a comma decimal mark as thousands", () => {
  for (const raw of ["25,50", "1,2,5", "1,25"]) {
    const result = parse({ ...yapeReceived, text: `Yape! Lucía Quispe Mamani te envió un pago por S/ ${raw}` });
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_AMOUNT" } });
  }
});

test("normalizes accents, whitespace and the title before matching", () => {
  const notification = { ...yapeReceived, title: " Confirmación de Pago ".normalize("NFD"), text: "Yape! Lucía  Quispe\nMamani te envió un pago por S/ 25".normalize("NFD") };
  expect(parse(notification)).toMatchObject({ success: true, data: { amount: { amount: 25 }, senderName: "Lucía Quispe Mamani", code: null } });
});
