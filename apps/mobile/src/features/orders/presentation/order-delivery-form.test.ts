import type { DeliveryQuotation, QuotedRate } from "@mobile/features/delivery-settings/application/quotation";
import { deliveryModel, deliveryRequest, deliveryValuesFromOrder, emptyDeliveryValues, startedDelivery, withAutoSelection, withChoice, withDistrict,
  type DeliveryFormContext, type OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dispatch = (...days: string[]) => ({ days: days as [string, ...string[]], transitDays: 2 as const });
const agency = (n: number) => ({ id: id(n), name: `Branch ${n}`, address: "Av. Test 123", courier: { id: id(41), name: "Shalom" },
  location: { country: "PE" as const, districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" } });
const homeRate = (n: number, days?: readonly string[]) => ({ optionId: id(60 + n), id: id(30 + n), method: "home" as const, name: `Rate ${n}`, zoneName: "Lima",
  price: { amount: 8, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null, ...(days ? { dispatch: dispatch(...days) } : {}) });
const agencyRate = (days: readonly string[]) => ({ ...homeRate(9, days), method: "agency" as const, agencies: [agency(40), agency(42)] });
const quoted = (rates: readonly unknown[], districtCode = "150122", savedDispatch?: unknown) =>
  ({ id: id(33), districtCode, rates: rates as QuotedRate[], ...(savedDispatch !== undefined ? { savedDispatch } : {}) }) as DeliveryQuotation;

const recipient = { name: "Ana", phone: "+51987654321", identity: { kind: "document" as const, documentType: "national_id" as const, document: "1" } };
const saved = { method: "agency" as const, recipient, courier: { id: id(41), name: "Shalom" },
  destination: { country: "PE", districtCode: "150122", province: "LIMA METROPOLITANA", department: "LIMA", district: "MIRAFLORES" }, 
  agency: agency(40), pricing: { quotationId: id(33), rateId: id(39), optionId: id(69), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
  recordedBy: { kind: "seller" as const, userId: "seller" } } as unknown as NonNullable<DeliveryFormContext["saved"]>["delivery"];
const settings = { version: 1, home: { enabled: true }, agency: { enabled: true }, couriers: [], store: { enabled: true as const, pickupPoint: { name: "Pickup", address: "Here", instructions: null } } };
const off = { version: 2, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false as const, pickupPoint: null } };

const context = (quotation: DeliveryQuotation | null, more: Partial<DeliveryFormContext> = {}): DeliveryFormContext =>
  ({ saved: null, baseDay: null, baseTransit: null, settings, quotation, ...more });
const savedContext = (quotation: DeliveryQuotation | null, baseDay: string | null = "2026-12-20") =>
  context(quotation, { saved: { delivery: saved, cost: { amount: 7, currency: "PEN" } }, baseDay, baseTransit: baseDay ? 2 : null });
const savedValues = () => deliveryValuesFromOrder({ buyer: null, delivery: saved });
const blank = (more: Partial<OrderDeliveryFormValues> = {}) => ({ ...emptyDeliveryValues("Ana", "999001"), districtCode: "150122", address: "Street", ...more });
const picked = (values: OrderDeliveryFormValues, day: string | null) => ({ ...values, day, pickedDay: day });
const dayOf = (values: OrderDeliveryFormValues, form: DeliveryFormContext) => deliveryModel(values, form).day;
const choose = (values: OrderDeliveryFormValues, choice: string, form: DeliveryFormContext) => withChoice(values, choice, "home", form);

test("changing only the agency keeps the saved day and adds none", () => {
  const rates = quoted([agencyRate(["2026-12-29"])]);
  for (const baseDay of ["2026-12-20", null]) {
    const form = savedContext(rates, baseDay);
    const model = deliveryModel({ ...savedValues(), agencyId: id(42) }, form);
    expect(model.day).toBe(baseDay);
    expect(model.notice).toBeNull();
    expect(deliveryRequest({ ...savedValues(), agencyId: id(42) }, model, form, "PEN")).toMatchObject({ kind: "send", request: { scheduledDispatchDate: baseDay } });
  }
});

test("a chosen day stays when a new quotation no longer offers it", () => {
  const first = context(quoted([homeRate(1, ["2026-12-28", "2026-12-31"])]));
  const chosen = picked(choose(blank(), id(61), first), "2026-12-31");
  for (const form of [context(quoted([homeRate(1, ["2026-12-29"])])), context(quoted([homeRate(1)])), context(null)]) {
    const model = deliveryModel(chosen, form);
    expect(model.day).toBe("2026-12-31");
    expect(model.dayOptions).toContain("2026-12-31");
    expect(model.showDay).toBe(true);
  }
  expect(dayOf(picked(savedValues(), "2026-12-31"), savedContext(quoted([agencyRate(["2026-12-29"])])))).toBe("2026-12-31");
});

test("the day a chosen option got stays when it is quoted again", () => {
  const first = context(quoted([homeRate(1, ["2026-12-28"]), homeRate(2)]));
  const chosen = choose(blank(), id(61), first);
  expect(dayOf(chosen, context(quoted([homeRate(1, ["2026-12-29"]), homeRate(2)])))).toBe("2026-12-28");
});

test("choosing the same option after a refused save keeps the chosen day", () => {
  const form = context(quoted([homeRate(1, ["2026-12-29"]), homeRate(2)]));
  const refused = { ...picked(blank(), "2026-12-31"), choice: "", dayChoice: id(61) };
  expect(choose(refused, id(61), form).day).toBe("2026-12-31");
});

test("another option that does not ship the chosen day selects its first day", () => {
  const form = context(quoted([homeRate(1, ["2026-12-31"]), homeRate(2, ["2026-12-28", "2026-12-29"])]));
  const chosen = picked(choose(blank(), id(61), form), "2026-12-31");
  expect(choose(chosen, id(62), form).day).toBe("2026-12-28");
});

test("another option takes the picked day, the saved one or the current one, in that order", () => {
  const form = savedContext(quoted([homeRate(1, ["2026-12-20", "2026-12-28", "2026-12-31"]), homeRate(2, ["2026-12-27", "2026-12-28"]),
    homeRate(3, ["2026-12-27", "2026-12-31"])]));
  const first = choose(savedValues(), id(61), form);
  expect(first.day).toBe("2026-12-20");
  expect(choose(picked(first, "2026-12-31"), id(63), form).day).toBe("2026-12-31");
  expect(choose(picked(first, "2026-12-28"), id(62), form).day).toBe("2026-12-28");
  // Neither picked nor saved: the current day.
  expect(choose({ ...first, day: "2026-12-28" }, id(62), form).day).toBe("2026-12-28");
});

test("«Sin día» is not remembered when another option is chosen", () => {
  const form = savedContext(quoted([homeRate(1, ["2026-12-20", "2026-12-28"]), homeRate(2, ["2026-12-28", "2026-12-29"])]));
  // The saved day when the option ships it, otherwise its first day.
  expect(choose(picked(savedValues(), null), id(61), form).day).toBe("2026-12-20");
  expect(choose(picked(savedValues(), null), id(62), form).day).toBe("2026-12-28");
  const sale = context(quoted([homeRate(1, ["2026-12-28"]), homeRate(2, ["2026-12-29"])]));
  expect(choose(picked(choose(blank(), id(61), sale), null), id(62), sale).day).toBe("2026-12-29");
});

test("choosing the same option again keeps «Sin día», also after a refused save", () => {
  const form = context(quoted([homeRate(1, ["2026-12-28"]), homeRate(2, ["2026-12-29"])]));
  const chosen = picked(choose(blank(), id(61), form), null);
  expect(dayOf(choose(chosen, id(61), form), form)).toBeNull();
  expect(dayOf(choose({ ...chosen, choice: "", dayChoice: id(61) }, id(61), form), form)).toBeNull();
});

test("going back to the saved delivery after «Sin día» restores its day", () => {
  const form = savedContext(quoted([agencyRate(["2026-12-29"]), homeRate(1, ["2026-12-28"])]));
  const away = picked(choose(savedValues(), id(61), form), null);
  const back = withChoice(away, "saved", "agency", form);
  expect(dayOf(back, form)).toBe("2026-12-20");
  expect(deliveryRequest(back, deliveryModel(back, form), form, "PEN")).toEqual({ kind: "unchanged" });
});

test("after «Sin día», another option without dispatch days clears a day with an arrival date and keeps a noted one", () => {
  const dated = savedContext(quoted([agencyRate(["2026-12-29"]), homeRate(1)]));
  for (const choice of [id(61), "store"]) {
    expect(dayOf(choose(picked(savedValues(), null), choice, dated), dated)).toBeNull();
    const noted = { ...dated, baseTransit: null };
    expect(dayOf(choose(picked(savedValues(), null), choice, noted), noted)).toBe("2026-12-20");
  }
});

test("«Sin día» set after choosing another option saves the order without a day", () => {
  const form = savedContext(quoted([agencyRate(["2026-12-29"]), homeRate(1, ["2026-12-28"])]));
  const values = picked({ ...choose(savedValues(), id(61), form), address: "Street" }, null);
  expect(deliveryRequest(values, deliveryModel(values, form), form, "PEN")).toMatchObject({ kind: "send", request: { scheduledDispatchDate: null } });
});

test("returning to the saved delivery with another agency chosen counts as no change", () => {
  const form = savedContext(quoted([agencyRate(["2026-12-29"]), homeRate(1, ["2026-12-28"])]));
  const away = choose({ ...savedValues(), agencyId: id(42) }, id(61), form);
  const back = withChoice(away, "saved", "agency", form);
  expect(deliveryRequest(back, deliveryModel(back, form), form, "PEN")).toEqual({ kind: "unchanged" });
});

test("returning to the saved delivery through its district keeps a picked day", () => {
  const form = savedContext(quoted([agencyRate(["2026-12-29"])]));
  for (const [values, day] of [[savedValues(), "2026-12-20"], [picked(savedValues(), "2026-12-29"), "2026-12-29"]] as const) {
    const back = withDistrict(withDistrict(values, "150101", form), "150122", form);
    expect(dayOf(back, form)).toBe(day);
  }
});

test("a single option of another district is selected by itself and counts as another option", () => {
  const form = context(quoted([homeRate(1, ["2026-12-28"])]), { settings: { ...settings, store: off.store } });
  const moved = context(quoted([homeRate(2, ["2026-12-29"])], "150101"), { settings: form.settings });
  const chosen = choose(blank(), id(61), form);
  const values = { ...chosen, districtCode: "150101" };
  const model = deliveryModel(values, moved);
  expect(model.choice).toBe(id(62));
  expect(withAutoSelection(values, model, moved).day).toBe("2026-12-29");
});

test("with every method off only the day is saved", () => {
  const form = context(null, { settings: off, baseDay: "2026-12-31", opened: emptyDeliveryValues("Ana", "999001") });
  const values = picked(blank(), null);
  expect(deliveryRequest(values, deliveryModel(values, form), form, "PEN")).toEqual({ kind: "send", request: { scheduledDispatchDate: null } });
});

const single = (n: number, days: string, districtCode = "150122") =>
  context(quoted([homeRate(n, [days])], districtCode), { settings: { ...settings, store: off.store } });
const selected = (values: OrderDeliveryFormValues, form: DeliveryFormContext) => withAutoSelection(values, deliveryModel(values, form), form);

test("an option selected by itself after another one selected by itself takes its own first day", () => {
  const first = selected(blank(), single(1, "2026-12-28"));
  expect(first.day).toBe("2026-12-28");
  expect(selected({ ...first, districtCode: "150101" }, single(2, "2026-12-29", "150101")).day).toBe("2026-12-29");
});

test("an option selected by itself keeps its day when it is quoted again", () => {
  const first = selected(blank(), single(1, "2026-12-28"));
  expect(selected(first, single(1, "2026-12-29"))).toBe(first);
});

test("an option selected by itself keeps «Sin día»", () => {
  expect(selected(picked(blank(), null), single(1, "2026-12-28")).day).toBeNull();
  // Also when it replaces the one the seller had tapped.
  const tapped = picked(choose(blank(), id(61), single(1, "2026-12-28")), null);
  const replaced = selected({ ...tapped, districtCode: "150101" }, single(2, "2026-12-29", "150101"));
  expect(replaced).toMatchObject({ choice: id(62), day: null });
});

test("an option selected by itself does not start a delivery", () => {
  const opened = blank();
  const values = selected(opened, single(1, "2026-12-28"));
  expect(values.choice).toBe("");
  expect(startedDelivery(values, opened)).toBe(false);
});

test("emptying the district drops a day the seller did not pick while no option was chosen", () => {
  const form = single(1, "2026-12-28");
  const emptied = (values: OrderDeliveryFormValues) => withDistrict(values, "", form);
  const automatic = emptied(selected(blank(), form));
  expect(automatic.day).toBeUndefined();
  expect(automatic.dayChoice).toBeUndefined();
  expect(emptied(picked(blank(), "2026-12-31")).day).toBe("2026-12-31");
  expect(emptied(picked(blank(), null)).day).toBeNull();
  // Noted in the row and then moved by the option: the noted one comes back.
  expect(emptied({ ...blank(), day: "2026-12-28", pickedDay: "2026-12-30" }).day).toBe("2026-12-30");
});
