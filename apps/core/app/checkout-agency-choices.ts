import { compareOptionalPrice } from "@shared/money";
import type { BuyerDeliveryRateContract, QuotedAgencyContract } from "@shared/contracts/quotations";

type Money = BuyerDeliveryRateContract["orderTotal"];
type DeliveryPayment = BuyerDeliveryRateContract["deliveryPayment"];
/** `orderTotal` is the order total core computed for this rate: the checkout shows it and never adds amounts. */
export type AgencyChoice = Readonly<{ agency: QuotedAgencyContract; rateId: string; optionName: string; price: Money | null; deliveryPayment: DeliveryPayment; extraFee: BuyerDeliveryRateContract["extraFee"]; orderTotal: Money; deliveryCharge?: Money; savings?: Money;
  /** The days of the option that gives this price, when it has them. */
  dispatch?: BuyerDeliveryRateContract["dispatch"] }>;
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
export function agencyChoices(rates: readonly BuyerDeliveryRateContract[]): AgencyChoices {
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
