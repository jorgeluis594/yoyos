import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { BuyerError, InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** What a sale chooses to issue. The buyer is what was typed; the country rules parse it. */
export type VoucherChoice =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "sales_note" }>
  | Readonly<{ kind: "consumer" | "business"; buyer: unknown }>;
/** What a business can issue now. It does not look at the provider connection. */
export type VoucherOptions = "unavailable" | "sales_note_only" | "all";
export type VoucherRefusal = InvoicingUnavailable | BuyerError | Readonly<{ code: "PROFILE_INCOMPLETE" | "TOKEN_REFUSED"; message: string }>;

type ReadFailure = PersistenceUnavailable | InvalidStoredData;
type FindFiscalProfile = (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, ReadFailure>>;
export type VoucherCheckDeps = Readonly<{ countryOf: (country: string) => InvoicingCountryRules | null; findFiscalProfile: FindFiscalProfile }>;

/** The fiscal profile a boleta or factura is issued with. The issue and the check before a sale both ask here, so they cannot drift apart. */
export async function issuingProfile(companyId: string, rules: InvoicingCountryRules, find: FindFiscalProfile):
  Promise<Result<FiscalProfileView, ReadFailure | Readonly<{ code: "PROFILE_INCOMPLETE"; message: string }>>> {
  const profile = await find(companyId, rules);
  if (!profile.success) return profile;
  return profile.data ? ok(profile.data) : err({ code: "PROFILE_INCOMPLETE", message: "The fiscal profile is not configured" });
}

/** A profile saved before the business is set up at the provider cannot issue. */
export function requireConnected(profile: FiscalProfileView): Result<null, Readonly<{ code: "TOKEN_REFUSED"; message: string }>> {
  return profile.connected ? ok(null) : err({ code: "TOKEN_REFUSED", message: "The business is not set up at the invoicing provider" });
}

/** Whether the chosen voucher could be issued for a sale of this total, before the sale exists. `canSubmit`: the server can reach the provider. */
export async function checkVoucher(input: Readonly<{ choice: VoucherChoice; total: Money }>, access: SellerAccess,
  deps: VoucherCheckDeps & Readonly<{ canSubmit: (access: SellerAccess) => boolean }>): Promise<Result<null, VoucherRefusal | ReadFailure>> {
  const { choice } = input;
  if (choice.kind === "none") return ok(null);
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  if (choice.kind === "sales_note") return ok(null);
  if (!deps.canSubmit(access)) return err(invoicingUnavailable());
  const buyer = rules.parseTaxBuyer(choice.kind, input.total, choice.buyer);
  if (!buyer.success) return buyer;
  const profile = await issuingProfile(access.companyId, rules, deps.findFiscalProfile);
  if (!profile.success) return profile;
  return requireConnected(profile.data);
}

export async function voucherOptions(access: SellerAccess, deps: VoucherCheckDeps): Promise<Result<VoucherOptions, ReadFailure>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return ok("unavailable");
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  return ok(profile.data ? "all" : "sales_note_only");
}
