import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import { checkVoucher, voucherOptions, type VoucherChoice } from "@core/src/features/invoicing/application/voucher-check";

const access = { companyId: "company", userId: "ana", country: "PE" };
const total = (amount: number) => ({ amount, currency: "PEN" as const });
const connected = { connected: true } as FiscalProfileView;
const dependencies = (profile: FiscalProfileView | null = connected, country: typeof peruRules | null = peruRules) => ({
  countryOf: () => country, findFiscalProfile: vi.fn(async () => ok(profile)), canSubmit: () => true,
});
const noBuyer: VoucherChoice = { kind: "consumer", buyer: {} };

test("a sale without voucher needs no fiscal data", async () => {
  const deps = dependencies(null, null);
  expect(await checkVoucher({ choice: { kind: "none" }, total: total(900) }, access, deps)).toEqual(ok(null));
  expect(deps.findFiscalProfile).not.toHaveBeenCalled();
  expect(await checkVoucher({ choice: { kind: "sales_note" }, total: total(900) }, access, dependencies(null))).toEqual(ok(null));
});

test("the buyer is required above the limit of the country", async () => {
  expect(await checkVoucher({ choice: noBuyer, total: total(700) }, access, dependencies())).toEqual(ok(null));
  expect(await checkVoucher({ choice: noBuyer, total: total(700.01) }, access, dependencies())).toMatchObject({ success: false,
    error: { code: "INVALID_BUYER", issues: [{ field: "documentNumber", rule: "buyer_required" }, { field: "name", rule: "buyer_required" }] } });
});

test("a business that is not connected cannot charge with a tax document", async () => {
  const unconnected = dependencies({ connected: false } as FiscalProfileView);
  expect(await checkVoucher({ choice: noBuyer, total: total(89) }, access, unconnected)).toMatchObject({ success: false, error: { code: "TOKEN_REFUSED" } });
  expect(await checkVoucher({ choice: { kind: "sales_note" }, total: total(89) }, access, unconnected)).toEqual(ok(null));
  expect(await checkVoucher({ choice: noBuyer, total: total(89) }, access, dependencies(null))).toMatchObject({ success: false, error: { code: "PROFILE_INCOMPLETE" } });
  expect(await checkVoucher({ choice: noBuyer, total: total(89) }, access, dependencies(connected, null))).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
});

test("what a business can issue depends on the country switch and the fiscal profile, not the connection", async () => {
  expect(await voucherOptions(access, dependencies(connected, null))).toEqual(ok("unavailable"));
  expect(await voucherOptions(access, dependencies(null))).toEqual(ok("sales_note_only"));
  expect(await voucherOptions(access, dependencies({ connected: false } as FiscalProfileView))).toEqual(ok("all"));
});
