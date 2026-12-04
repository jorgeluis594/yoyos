import { validateCompany } from "./company";

const invalid = { success: false, error: { code: "INVALID_COMPANY", message: "Company requires a name, supported country and a nonempty ID when provided" } };

test("a company with a name and supported country is valid with or without an ID", () => {
  expect(validateCompany({ name: "Kira", country: "PE" }).success).toBe(true);
  expect(validateCompany({ id: "c1", name: "Kira", country: "PE" }).success).toBe(true);
});

test("a company with a blank name, blank ID, non-string fields or unsupported country is invalid", () => {
  expect(validateCompany({ name: "  ", country: "PE" })).toMatchObject(invalid);
  expect(validateCompany({ name: 5 as never, country: "PE" })).toMatchObject(invalid);
  expect(validateCompany({ name: "Kira", country: "XX" as never })).toMatchObject(invalid);
  expect(validateCompany({ id: "  ", name: "Kira", country: "PE" })).toMatchObject(invalid);
  expect(validateCompany({ id: 7 as never, name: "Kira", country: "PE" })).toMatchObject(invalid);
  expect(validateCompany(null as never)).toMatchObject(invalid);
});
