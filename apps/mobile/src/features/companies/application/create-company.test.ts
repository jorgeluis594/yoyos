import { err, ok } from "@shared/functional";
import { createCompany, normalizeCompanyDraft } from "./create-company";

const invalid = err({ code: "INVALID_COMPANY", message: "Company name or country is invalid" });

test("the company name is trimmed and accepted between 1 and 120 characters", () => {
  expect(normalizeCompanyDraft({ name: "  Kira  ", country: "PE" })).toEqual(ok({ name: "Kira", country: "PE" }));
  expect(normalizeCompanyDraft({ name: "a", country: "PE" })).toEqual(ok({ name: "a", country: "PE" }));
  expect(normalizeCompanyDraft({ name: ` ${"a".repeat(120)} `, country: "PE" })).toEqual(ok({ name: "a".repeat(120), country: "PE" }));
});

test("blank names, names over 120 characters and unsupported countries are rejected", () => {
  expect(normalizeCompanyDraft({ name: "", country: "PE" })).toEqual(invalid);
  expect(normalizeCompanyDraft({ name: "   ", country: "PE" })).toEqual(invalid);
  expect(normalizeCompanyDraft({ name: "a".repeat(121), country: "PE" })).toEqual(invalid);
  expect(normalizeCompanyDraft({ name: "Kira", country: "XX" as never })).toEqual(invalid);
});

test("creating a company only reaches the server with a valid normalized draft", async () => {
  const sent: unknown[] = [];
  const send = async (input: unknown) => { sent.push(input); return ok({ companyId: "c1" }); };
  expect(await createCompany({ name: " ", country: "PE" }, send as never)).toEqual(invalid);
  expect(sent).toEqual([]);
  await createCompany({ name: " Kira ", country: "PE" }, send as never);
  expect(sent).toEqual([{ name: "Kira", country: "PE" }]);
});
