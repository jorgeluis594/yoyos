// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { voucherKindOf } from "@shared/in-store-voucher";
import { rememberedVoucherKind, rememberVoucherKind } from "@core/src/features/in-store-sales/presentation/voucher-state";

afterEach(() => window.localStorage.clear());

test("factura is not remembered", () => {
  expect(voucherKindOf(null, "all", rememberedVoucherKind())).toBe("sales_note");
  rememberVoucherKind("consumer");
  rememberVoucherKind("business");
  expect(rememberedVoucherKind()).toBe("consumer");
  expect(voucherKindOf(null, "all", rememberedVoucherKind())).toBe("consumer");
  // What the business can no longer issue is not proposed.
  expect(voucherKindOf(null, "sales_note_only", rememberedVoucherKind())).toBe("sales_note");
  expect(voucherKindOf(null, "unavailable", rememberedVoucherKind())).toBe("none");
});
