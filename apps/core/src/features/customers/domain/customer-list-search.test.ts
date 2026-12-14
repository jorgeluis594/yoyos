import { expect, test } from "vitest";
import { customerListFilter, customerSearchTerms } from "@core/src/features/customers/domain/customer-list-search";

const searched = (raw: string) => {
  const filter = customerListFilter(raw);
  if (filter.kind !== "search") throw new Error("fixture");
  return filter.search;
};

test("treats a search under three characters after trimming as no filter", () => {
  expect(customerListFilter(undefined)).toEqual({ kind: "all" });
  expect(customerListFilter("   ")).toEqual({ kind: "all" });
  expect(customerListFilter("  ca ")).toEqual({ kind: "all" });
  expect(customerListFilter(" abc ")).toEqual({ kind: "search", search: "abc" });
});

test("treats a search longer than 120 characters as matching nothing", () => {
  expect(customerListFilter("a".repeat(120)).kind).toBe("search");
  expect(customerListFilter("a".repeat(121))).toEqual({ kind: "no_match" });
});

test("derives name, document prefix and phone digits from «4567»", () => {
  expect(customerSearchTerms(searched("4567"))).toEqual({ name: "4567", documentPrefix: "4567", phoneDigits: "4567" });
});

test("derives phone digits from «+51 977-909» without a document prefix", () => {
  expect(customerSearchTerms(searched("+51 977-909"))).toEqual({ name: "+51 977-909", documentPrefix: null, phoneDigits: "51977909" });
});

test("keeps accents and spaces in the name term and gives no phone term for «carla r»", () => {
  const terms = customerSearchTerms(searched("  Ríos   de la  Cruz "));
  expect(terms.name).toBe("Ríos de la Cruz");
  expect(terms.phoneDigits).toBeNull();
  expect(customerSearchTerms(searched("carla r"))).toMatchObject({ name: "carla r", phoneDigits: null });
});
