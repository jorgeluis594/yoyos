import { describe, expect, test } from "vitest";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import { locationsFor } from "@shared/countries/locations";
import { resolveDistrict } from "@core/src/features/automatic-replies/domain/taking/delivery";
import { deliveryChoice, type DeliveryFacts } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { ChatQuote } from "@core/src/features/delivery-settings/application/quote-for-chat";

const locations = locationsFor("PE")!;
const everywhere = { departmentCodes: locations.departments.map(({ code }) => code), provinceCodes: [], districtCodes: [] };
const coverage = { home: null, agency: everywhere };
const money = (amount: number) => ({ amount, currency: "PEN" as const });

describe("the district of a delivery", () => {
  test("a district name shared by two covered districts asks for the province", () => {
    expect(resolveDistrict({ district: "Miraflores", province: null }, "agency", coverage, locations)).toEqual({ kind: "several" });
    expect(resolveDistrict({ district: "Miraflores", province: "Arequipa" }, "agency", coverage, locations)).toMatchObject({ kind: "covered" });
  });

  test("a district outside the coverage and unknown words are told apart", () => {
    const lima = { home: null, agency: { departmentCodes: [], provinceCodes: [], districtCodes: ["150101"] } } as unknown as DeliveryCoverage;
    expect(resolveDistrict({ district: "Cayma", province: null }, "agency", lima, locations)).toEqual({ kind: "not_covered" });
    expect(resolveDistrict({ district: "Narnia", province: null }, "agency", lima, locations)).toEqual({ kind: "unknown" });
  });
});

const agency = (id: string, name: string) => ({ agency: { id, name, address: "Av. Cayma 412", location: locations.deliveryDistrict("040103" as never)!,
  courier: { id: "courier", name: "Shalom" } }, rateId: "rate", optionName: "Agencia", price: money(8), deliveryPayment: "prepaid", extraFee: null,
  orderTotal: money(43), deliveryCharge: money(8) });
const quote = { quotationId: "quotation", locations, home: [], pickup: null, optionOfRate: new Map([["rate", "option"]]),
  agencies: { level: "district", choices: [agency("one", "Shalom Cayma Plaza"), agency("two", "Shalom Cayma Puente")] } } as unknown as ChatQuote;
const facts = (agencyWords: string): DeliveryFacts => ({ data: { ...emptyTakenData, method: "agency", place: { district: "Cayma", province: null }, agencyWords },
  order: null, methods: ["agency"], locations, district: { kind: "covered", code: "040103" as never }, quote, pickup: null });

describe("the agency of a delivery", () => {
  test("words that fit several agencies choose none", () => {
    const choice = deliveryChoice(facts("shalom cayma"));
    expect(choice.single).toBeNull();
    expect(choice.list?.offers.map(({ name }) => name)).toEqual(["Shalom Cayma Plaza", "Shalom Cayma Puente"]);
    expect(choice.missing).toContain("agency");
  });

  test("words that name one agency choose it and ask for the document", () => {
    const choice = deliveryChoice(facts("puente"));
    expect(choice.single).toMatchObject({ total: money(43), destination: { method: "agency", name: "Shalom Cayma Puente" } });
    expect(choice.missing).toContain("document");
    expect(choice.save).toBeNull();
  });
});
