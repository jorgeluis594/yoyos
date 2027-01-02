import { describe, expect, test } from "vitest";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import { locationsFor } from "@shared/countries/locations";
import { resolveDistrict } from "@core/src/features/automatic-replies/domain/taking/delivery";
import { deliveryChoice, type DeliveryFacts } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import { emptyTakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";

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
const quote = { quotationId: "quotation", locations, home: [], pickup: null, optionOfRate: new Map([["rate", "option"]]), optionsOfAgency: new Map(), freeDeliveryOfRate: new Map(),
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

const homeRate = (optionId: string, name: string) => ({ method: "home", id: `rate-${optionId}`, optionId, name, price: money(8), deliveryPayment: "prepaid",
  extraFee: null, orderTotal: money(43), deliveryCharge: money(8) });
const homeQuote = (...options: string[]) => ({ quotationId: "quotation", locations, agencies: { level: "none", choices: [] }, pickup: null, optionOfRate: new Map(), optionsOfAgency: new Map(), freeDeliveryOfRate: new Map(),
  home: options.map((option) => homeRate(option, option)) }) as unknown as ChatQuote;
const order = (delivery: unknown = null) => ({ delivery, discounts: null, itemsTotal: money(35), total: money(43), buyer: { name: "Ana Torres" },
  buyerContact: { phone: "+51987654321" } }) as unknown as OrderAggregate;
const savedHome = { method: "home", destination: { districtCode: "150122", address: "Av. Larco 1", instructions: "Timbre 2", district: "Miraflores" },
  pricing: { optionId: "express", deliveryPayment: "prepaid", extraFee: null }, recipient: { name: "Ana Torres", phone: "+51987654321", identity: { kind: "absent" } } };
const homeFacts = (changes: Partial<DeliveryFacts> = {}): DeliveryFacts => ({ data: { ...emptyTakenData, method: "home", place: { district: "Cayma", province: null },
  address: "Av. Cayma 412" }, order: order(), methods: ["home"], locations, district: { kind: "covered", code: "040103" as never }, quote: homeQuote("express", "same-day"),
  pickup: null, ...changes });

describe("the home delivery of an order", () => {
  test("several options are a datum asked with their list, also before the quote", () => {
    const choice = deliveryChoice(homeFacts());
    expect(choice.missing).toEqual(["delivery_option"]);
    expect(choice.list?.offers).toHaveLength(2);
    expect(deliveryChoice(homeFacts({ quote: null })).missing).toEqual(["delivery_option"]);
    expect(deliveryChoice(homeFacts({ quote: homeQuote("express") })).missing).toEqual([]);
  });

  test("a way of receiving the store does not offer counts as not given", () => {
    const choice = deliveryChoice(homeFacts({ data: { ...emptyTakenData, method: "store" }, methods: ["home", "agency"], district: null, quote: null }));
    expect(choice.missing).toContain("method");
  });

  test("the saved address and its instructions stay only in the same district", () => {
    const moved = { ...emptyTakenData, place: { district: "Cayma", province: null } };
    const other = deliveryChoice(homeFacts({ data: moved, order: order(savedHome), quote: homeQuote("express") }));
    expect(other.missing).toContain("address");
    expect(other.save).toBeNull();
    const same = deliveryChoice(homeFacts({ data: moved, order: order(savedHome), district: { kind: "covered", code: "150122" as never }, quote: homeQuote("express") }));
    expect(same.save?.selection).toMatchObject({ destination: { address: "Av. Larco 1", instructions: "Timbre 2" } });
  });

  test("another recipient gives their own document", () => {
    const saved = { method: "agency", agency: { id: "one" }, recipient: { name: "Ana Torres", phone: "+51987654321", identity: { kind: "document", document: "45678901" } } };
    const named = (name: string) => deliveryChoice({ ...facts("puente"), data: { ...facts("puente").data, recipient: { name, phone: "+51911111111" as never } },
      order: order(saved) });
    expect(named("Luis Paz").missing).toContain("document");
    expect(named("ana torres").missing).not.toContain("document");
  });
});
