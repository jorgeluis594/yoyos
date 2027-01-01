import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { FiscalProfileView } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import { invoicingUnavailable, type InvalidStoredData, type InvoicingUnavailable, type PersistenceUnavailable, type SellerAccess } from "@core/src/features/invoicing/application/seller-access";

export type AutomaticIssueAvailability = "available" | "profile_incomplete" | "not_active";
export type AutomaticIssue = Readonly<{ on: boolean; availability: AutomaticIssueAvailability }>;

type Failure = InvoicingUnavailable | PersistenceUnavailable | InvalidStoredData;
export type AutomaticIssueUnavailable = Readonly<{ code: "AUTOMATIC_ISSUE_UNAVAILABLE"; message: string; reason: Exclude<AutomaticIssueAvailability, "available"> }>;

export type ReadAutomaticIssueDeps = Readonly<{
  countryOf: (country: string) => InvoicingCountryRules | null;
  /** Whether this deployment can issue at all. */
  configured: boolean;
  findFiscalProfile: (companyId: string, rules: InvoicingCountryRules) => Promise<Result<FiscalProfileView | null, PersistenceUnavailable | InvalidStoredData>>;
  findAutomaticIssueSince: () => Promise<Result<Date | null, PersistenceUnavailable | InvalidStoredData>>;
}>;
export type ChangeAutomaticIssueDeps = ReadAutomaticIssueDeps & Readonly<{
  /** Switching on writes the date only if it was off. */
  saveAutomaticIssueSince: (since: Date | null) => Promise<Result<Readonly<{ changed: boolean }>, PersistenceUnavailable>>;
  log: InvoicingLog;
  clock: () => Date;
}>;

async function availabilityOf(access: SellerAccess, rules: InvoicingCountryRules, deps: ReadAutomaticIssueDeps): Promise<Result<AutomaticIssueAvailability, Failure>> {
  const profile = await deps.findFiscalProfile(access.companyId, rules);
  if (!profile.success) return profile;
  if (!profile.data) return ok("profile_incomplete");
  return ok(profile.data.connected && deps.configured ? "available" : "not_active");
}

export async function readAutomaticIssue(access: SellerAccess, deps: ReadAutomaticIssueDeps): Promise<Result<AutomaticIssue, Failure>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  const availability = await availabilityOf(access, rules, deps);
  if (!availability.success) return availability;
  const since = await deps.findAutomaticIssueSince();
  return since.success ? ok({ on: since.data !== null, availability: availability.data }) : since;
}

/** Switching off is always accepted; switching on needs a business that can issue. Repeating either changes nothing. */
export async function changeAutomaticIssue(input: Readonly<{ on: boolean }>, access: SellerAccess, deps: ChangeAutomaticIssueDeps): Promise<Result<null, Failure | AutomaticIssueUnavailable>> {
  const rules = deps.countryOf(access.country);
  if (!rules) return err(invoicingUnavailable());
  if (input.on) {
    const availability = await availabilityOf(access, rules, deps);
    if (!availability.success) return availability;
    if (availability.data !== "available") return err({ code: "AUTOMATIC_ISSUE_UNAVAILABLE", message: "The business cannot issue yet", reason: availability.data });
  }
  const saved = await deps.saveAutomaticIssueSince(input.on ? deps.clock() : null);
  if (!saved.success) return saved;
  if (saved.data.changed) deps.log.info({ event: "automatic_issue_changed", companyId: access.companyId, userId: access.userId, on: input.on }, "automatic_issue_changed");
  return ok(null);
}
