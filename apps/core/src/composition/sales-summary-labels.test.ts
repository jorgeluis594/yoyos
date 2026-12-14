import { describe, expect, test } from "vitest";
import { methodLabel } from "@core/src/composition/sales-summary-labels";

const received = (method: "digital_wallet" | "bank_transfer" | "cash", walletProvider: "yape" | "plin" | null, paymentMethodName: string | null) =>
  ({ method, walletProvider, paymentMethodName, amount: { amount: 1, currency: "PEN" as const } });

describe("the received-by label of the sales summary", () => {
  test("labels a payment by its method name and an old one by today's label", () => {
    expect(methodLabel(received("digital_wallet", "yape", "Yape Rosa"))).toBe("Yape Rosa");
    expect(methodLabel(received("cash", null, "Efectivo"))).toBe("Efectivo");
    expect(methodLabel(received("digital_wallet", "plin", null))).toBe("Plin");
    expect(methodLabel(received("bank_transfer", null, null))).toBe("Transferencia bancaria");
    expect(methodLabel(received("cash", null, null))).toBe("Efectivo");
    expect(methodLabel(received("digital_wallet", null, null))).toBe("Billetera digital sin especificar");
  });
});
