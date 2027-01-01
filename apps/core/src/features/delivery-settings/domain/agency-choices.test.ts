import { expect, test } from "vitest";
import type { BuyerDeliveryRateContract, QuotedAgencyContract } from "@shared/contracts/quotations";
import { agencyChoices, chosenAgency } from "@core/src/features/delivery-settings/domain/agency-choices";

const places = {
  cayma: { districtCode: "040103", district: "CAYMA", province: "AREQUIPA", department: "AREQUIPA" },
  yanahuara: { districtCode: "040126", district: "YANAHUARA", province: "AREQUIPA", department: "AREQUIPA" },
  mollendo: { districtCode: "040701", district: "MOLLENDO", province: "ISLAY", department: "AREQUIPA" },
  miraflores: { districtCode: "150122", district: "MIRAFLORES", province: "LIMA", department: "LIMA" },
};
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const agency = (n: number, name: string, courier: string, place: keyof typeof places, address = "Av. Ejército 1020"): QuotedAgencyContract => ({
  id: id(n), name, address, courier: { id: id(n + 100), name: courier }, location: { country: "PE", ...places[place] },
});
type AgencyRate = Extract<BuyerDeliveryRateContract, { method: "agency" }>;
const rate = (n: number, name: string, amount: number, agencies: QuotedAgencyContract[], level: AgencyRate["level"] = "district", dispatch: AgencyRate["dispatch"] = null): AgencyRate => ({
  id: id(n), optionId: id(n + 50), name, zoneName: "Arequipa", price: { amount, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null, orderTotal: { amount: amount + 100, currency: "PEN" }, method: "agency", agencies, level, dispatch,
});
const cayma = agency(1, "Agencia Cayma", "Shalom", "cayma");
const yanahuara = agency(2, "Agencia Yanahuara", "Shalom", "yanahuara");
const olva = agency(3, "Olva Cayma", "Olva", "cayma");
const rates = [rate(10, "Shalom", 12, [cayma, yanahuara]), rate(11, "Olva", 10, [olva])];
const names = (result: ReturnType<typeof agencyChoices>) => result.level === "none" ? [] : result.choices.map(choice => choice.agency.name);

test("the checkout lists each agency once at the lowest price of the nearest level", () => {
  const shared = rate(12, "Shalom periferia", 8, [cayma]);
  const farther = rate(13, "Olva", 1, [olva], "department");
  const result = agencyChoices([rate(10, "Shalom centro", 12, [cayma, yanahuara]), shared, farther]);
  expect(result.level).toBe("district");
  expect(names(result)).toEqual(["Agencia Cayma", "Agencia Yanahuara"]);
  expect(result.level !== "none" && result.choices[0]).toMatchObject({ rateId: shared.id, price: { amount: 8 } });
});

test("the level of the rates is the level of the list, and Olva at S/ 10.00 goes before Shalom at S/ 12.00", () => {
  const result = agencyChoices([rate(10, "Shalom", 12, [cayma, yanahuara], "province"), rate(11, "Olva", 10, [olva], "province")]);
  expect(result.level).toBe("province");
  expect(names(result)).toEqual(["Olva Cayma", "Agencia Cayma", "Agencia Yanahuara"]);
});

test("the days of an agency are those of the option that gives its price", () => {
  const dispatch = { days: ["2026-12-29"], transitDays: 2 as const };
  const result = agencyChoices([rate(10, "Shalom", 12, [cayma]), rate(11, "Shalom barato", 8, [cayma], "district", dispatch)]);
  expect(result.level !== "none" && result.choices[0]!.dispatch).toEqual(dispatch);
});

test("returns no agencies without an agency rate", () => {
  expect(agencyChoices([])).toEqual({ level: "none" });
});

test("returns no agencies when the quotation of the district has only home rates", () => {
  const home: BuyerDeliveryRateContract = { id: id(20), optionId: id(70), name: "Moto", zoneName: "Arequipa", price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null, orderTotal: { amount: 105, currency: "PEN" }, method: "home" };
  expect(agencyChoices([home])).toEqual({ level: "none" });
});

test("never adds agencies that the quotation did not return", () => {
  expect(agencyChoices([])).toEqual({ level: "none" });
  expect(names(agencyChoices([rate(10, "Shalom", 12, [cayma])]))).toEqual(["Agencia Cayma"]);
});

test("an agency in two options appears once with the cheaper option rate and price", () => {
  const result = agencyChoices([rate(10, "Shalom", 12, [cayma]), rate(12, "Shalom express", 15, [cayma])]);
  if (result.level === "none") throw new Error("expected choices");
  expect(result.choices).toHaveLength(1);
  expect(result.choices[0]).toMatchObject({ rateId: id(10), optionName: "Shalom", price: { amount: 12 } });
});

test("an agency in two options with equal price keeps the option whose name sorts first", () => {
  const result = agencyChoices([rate(12, "Zeta", 12, [cayma]), rate(13, "Alfa", 12, [cayma])]);
  if (result.level === "none") throw new Error("expected choices");
  expect(result.choices[0]).toMatchObject({ rateId: id(13), optionName: "Alfa" });
});

test("orders agencies within a level by price, then agency name, then courier name", () => {
  const beta = agency(5, "Beta", "Zeta", "cayma");
  const alfaB = agency(6, "Alfa", "Zeta", "cayma");
  const alfaA = agency(7, "Alfa", "Alpha", "cayma");
  const result = agencyChoices([rate(10, "Opt", 12, [beta, alfaB, alfaA]), rate(11, "Cheap", 8, [cayma])]);
  if (result.level === "none") throw new Error("expected choices");
  expect(result.choices.map(choice => choice.agency.id)).toEqual([cayma.id, alfaA.id, alfaB.id, beta.id]);
});

test("a single agency is chosen without a buyer selection", () => {
  const result = agencyChoices([rate(10, "Shalom", 12, [cayma])]);
  expect(chosenAgency(result, "")?.agency.id).toBe(cayma.id);
});

test("a chosen agency missing from the requoted list leaves no choice", () => {
  expect(chosenAgency(agencyChoices(rates), id(99))).toBeNull();
  expect(chosenAgency({ level: "none" }, cayma.id)).toBeNull();
});

test("a chosen agency keeps the buyer choice with the requoted price", () => {
  const requoted = [rate(10, "Shalom", 14, [cayma, yanahuara]), rates[1]];
  expect(chosenAgency(agencyChoices(requoted), cayma.id)).toMatchObject({ agency: { id: cayma.id }, price: { amount: 14 } });
});

const unpricedRate = (n: number, name: string, agencies: QuotedAgencyContract[]): BuyerDeliveryRateContract =>
  ({ ...rate(n, name, 0, agencies), price: null, deliveryPayment: "at_destination", orderTotal: { amount: 100, currency: "PEN" } });

test("agencyChoices lists unpriced agencies after priced ones by agency then courier name", () => {
  const zeta = agency(4, "Zeta Cayma", "Shalom", "cayma");
  const alfa = agency(5, "Alfa Cayma", "Shalom", "cayma");
  const result = agencyChoices([unpricedRate(20, "Sin precio", [zeta, alfa]), rate(11, "Olva", 10, [olva])]);
  expect(names(result)).toEqual(["Olva Cayma", "Alfa Cayma", "Zeta Cayma"]);
});

test("agencyChoices keeps the priced option when an agency is in a priced and an unpriced option", () => {
  const result = agencyChoices([unpricedRate(20, "Sin precio", [cayma]), rate(10, "Shalom", 12, [cayma])]);
  expect(chosenAgency(result, cayma.id)).toMatchObject({ rateId: id(10), price: { amount: 12 } });
  expect(names(result)).toEqual(["Agencia Cayma"]);
});
