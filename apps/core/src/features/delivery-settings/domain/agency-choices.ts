import { compareOptionalPrice } from "@shared/money";
import type { Money } from "@shared/money";
import type { Country } from "@shared/country";
import type { AgencyLevel } from "@core/src/features/delivery-settings/domain/nearest-agencies";
import type { DeliveryExtraFee, DeliveryPayment } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { TransitDays } from "@shared/dispatch-days";

export type OfferedAgency = Readonly<{ id: string; name: string; address: string;
  location: Readonly<{ country: Country; districtCode: string; district: string; province: string; department: string }>; courier: Readonly<{ id: string; name: string }> }>;
type RateTotal = Readonly<{ id: string; optionId: string; name: string; zoneName: string; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null;
  dispatch?: Readonly<{ days: string[]; transitDays: TransitDays }> | null; orderTotal: Money; deliveryCharge?: Money; savings?: Money }>;
/** A quoted rate with the order total it would produce. */
export type TotaledRate = RateTotal & (Readonly<{ method: "home" }> | Readonly<{ method: "agency"; agencies: readonly OfferedAgency[]; level?: AgencyLevel }>);
/** `orderTotal` is the order total core computed for this rate: the checkout shows it and never adds amounts. */
export type AgencyChoice = Readonly<{ agency: OfferedAgency; rateId: string; optionName: string; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; orderTotal: Money; deliveryCharge?: Money; savings?: Money;
  /** The days of the option that gives this price, when it has them. */
  dispatch?: RateTotal["dispatch"] }>;
export type AgencyChoiceLevel = "district" | "province" | "department";
export type AgencyChoices =
  | Readonly<{ level: AgencyChoiceLevel; choices: readonly [AgencyChoice, ...AgencyChoice[]] }>
  | Readonly<{ level: "none" }>;

const compare = (a: string, b: string) => a.localeCompare(b, "es");
const levels = ["district", "province", "department"] as const;

// A priced choice beats an unpriced one and a lower price wins; ties go to the option name, then the rate id, so the result is deterministic.
const better = (a: AgencyChoice, b: AgencyChoice) =>
  compareOptionalPrice(a.price, b.price) || compare(a.optionName, b.optionName) || compare(a.rateId, b.rateId);
const inOrder = (a: AgencyChoice, b: AgencyChoice) =>
  compareOptionalPrice(a.price, b.price) || compare(a.agency.name, b.agency.name) || compare(a.agency.courier.name, b.agency.courier.name) || compare(a.agency.id, b.agency.id);

/** Core sends only the agencies that apply to the district, each rate with their level: the nearest level of the list, each agency once at its lowest price. */
export function agencyChoices(rates: readonly TotaledRate[]): AgencyChoices {
  const quoted = rates.flatMap(rate => rate.method === "agency" ? [rate] : []);
  const level = levels.find(candidate => quoted.some(rate => (rate.level ?? "district") === candidate));
  if (!level) return { level: "none" };
  const byAgency = new Map<string, AgencyChoice>();
  for (const rate of quoted.filter(candidate => (candidate.level ?? "district") === level)) {
    for (const agency of rate.agencies) {
      const choice = { agency, rateId: rate.id, optionName: rate.name, price: rate.price, deliveryPayment: rate.deliveryPayment, extraFee: rate.extraFee, orderTotal: rate.orderTotal,
        ...rate.deliveryCharge ? { deliveryCharge: rate.deliveryCharge } : {}, ...rate.savings ? { savings: rate.savings } : {}, ...rate.dispatch ? { dispatch: rate.dispatch } : {} };
      const current = byAgency.get(agency.id);
      if (!current || better(choice, current) < 0) byAgency.set(agency.id, choice);
    }
  }
  const [first, ...rest] = [...byAgency.values()].sort(inOrder);
  return first ? { level, choices: [first, ...rest] } : { level: "none" };
}

export function chosenAgency(choices: AgencyChoices, agencyId: string): AgencyChoice | null {
  if (choices.level === "none") return null;
  if (choices.choices.length === 1) return choices.choices[0];
  return choices.choices.find(choice => choice.agency.id === agencyId) ?? null;
}
