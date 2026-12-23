import { describe, expect, test } from "vitest";
import { checkDiscount, type DiscountTarget } from "@core/src/features/orders/presentation/order-discount-view";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const order: DiscountTarget = { scope: "order", products: pen(80) };
const line: DiscountTarget = { scope: "line", regular: pen(50), quantity: 2, promotions: [{ id: "p", name: "Semana", value: { kind: "percent", percent: 20 } }],
  otherProducts: pen(0), orderDiscount: null };
const problem = (result: ReturnType<typeof checkDiscount>) => result.success ? null : result.error.code;

describe("the discount form", () => {
  test("shows what 10 % takes off S/ 80.00 and what remains", () => {
    expect(checkDiscount("percent", "10", order)).toMatchObject({ success: true, data: { off: pen(8), left: pen(72) } });
  });

  test("counts every unit of a line", () => {
    expect(checkDiscount("amount", "15,50", line)).toMatchObject({ success: true, data: { off: pen(31), left: pen(69) } });
  });

  test("refuses a value out of range, above the price or not beating the promotion", () => {
    expect(problem(checkDiscount("percent", "100", order))).toBe("percent");
    expect(problem(checkDiscount("percent", "10.5", order))).toBe("percent");
    expect(problem(checkDiscount("amount", "0", order))).toBe("amount");
    expect(problem(checkDiscount("amount", "51", line))).toBe("overPrice");
    expect(problem(checkDiscount("percent", "10", line))).toBe("promotion");
  });

  test("keeps at least a cent to charge for the products", () => {
    expect(problem(checkDiscount("amount", "80", order))).toBe("leaveSomething");
    expect(problem(checkDiscount("percent", "100", line))).toBe("leaveSomething");
    expect(checkDiscount("percent", "100", { ...line, otherProducts: pen(30) })).toMatchObject({ success: true });
  });
});
