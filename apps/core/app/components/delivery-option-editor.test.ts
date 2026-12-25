import { expect, test } from "vitest";
import { newOptionDraft, optionInput, type OptionDraft } from "@core/app/components/delivery-option-editor";

const zone = { id: "00000000-0000-4000-8000-000000000001", name: "Lima", enabled: true, departmentCodes: ["15"], provinceCodes: [], districtCodes: [], options: [] };
const check = (patch: Partial<OptionDraft>) =>
  optionInput({ ...newOptionDraft([]), name: "Bici", amount: "10", ...patch }, { zone, saved: null, couriers: [], currency: "PEN" });

test.each([{ feeName: "Embalaje" }, { feeAmount: "2" }])("an extra fee with only a name or only an amount is incomplete: %o", patch => {
  expect(check(patch)).toEqual({ errors: { extraFee: "feeIncomplete" } });
});

test.each(["abc", "-1", "1.234"])("%s is not an amount", amount => {
  expect(check({ amount })).toEqual({ errors: { price: "amountInvalid" } });
  expect(check({ feeName: "Embalaje", feeAmount: amount })).toEqual({ errors: { extraFee: "amountInvalid" } });
});

test("an empty price is accepted only when paid at destination", () => {
  expect(check({ amount: "" })).toEqual({ errors: { price: "priceRequired" } });
  expect(check({ amount: "", paidAtDestination: true })).toMatchObject({ input: { price: null, deliveryPayment: "at_destination" } });
});
