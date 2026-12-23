import assert from "node:assert/strict";
import { test } from "node:test";
import { currentAccessDtoSchema, createCompanyRequestSchema, createCompanyResponseSchema, apiErrorResponseSchema } from "./registration.ts";

const companyId = "123e4567-e89b-42d3-a456-426614174000";
const ready = { status: "ready", user: { id: "opaque-user", name: "Ana", companyId }, company: { id: companyId, name: "Tienda", country: "PE" }, permissions: ["products.manage", "a.future.permission"], features: ["a.future.feature"] };
const rejectedAt = (value, ...paths) => {
  const parsed = currentAccessDtoSchema.safeParse(value);
  assert(!parsed.success);
  assert.deepEqual(parsed.error.issues.map((issue) => issue.path), paths);
};

test("access contracts distinguish pending and ready and enforce the company link", () => {
  assert(currentAccessDtoSchema.safeParse({ status: "company_required", user: { id: "u", name: "Ana", companyId: null }, company: null }).success);
  assert(currentAccessDtoSchema.safeParse(ready).success);
  rejectedAt({ ...ready, company: { ...ready.company, id: crypto.randomUUID() } }, ["company", "id"]);
  rejectedAt({ ...ready, company: { ...ready.company, country: "ZZ" } }, ["company", "country"]);
  rejectedAt({ ...ready, user: { ...ready.user, companyId: "bad" } }, ["user", "companyId"], ["company", "id"]);
  rejectedAt({ ...ready, permissions: undefined }, ["permissions"]);
  rejectedAt({ ...ready, features: undefined }, ["features"]);
  assert(!currentAccessDtoSchema.safeParse({ status: "company_required", user: { id: "u", name: "Ana", companyId: null }, company: undefined }).success);
  assert.deepEqual(currentAccessDtoSchema.parse({ ...ready, token: "ignored", company: { ...ready.company, secret: "ignored" } }), ready);
});

test("a deactivated access keeps the company link and carries no permissions or features", () => {
  const deactivated = { status: "deactivated", user: ready.user, company: ready.company };
  assert.deepEqual(currentAccessDtoSchema.parse(deactivated), deactivated);
  rejectedAt({ ...deactivated, company: { ...ready.company, id: crypto.randomUUID() } }, ["company", "id"]);
});

test("company and error contracts validate JSON fields", () => {
  assert(createCompanyRequestSchema.safeParse({ name: "Tienda", country: "PE" }).success);
  assert(!createCompanyRequestSchema.safeParse({ name: "Tienda", country: "ZZ" }).success);
  assert.deepEqual(createCompanyRequestSchema.parse({ name: "Tienda", country: "PE", userId: "other" }), { name: "Tienda", country: "PE" });
  assert(createCompanyResponseSchema.safeParse({ companyId }).success);
  assert(!createCompanyResponseSchema.safeParse({ companyId: "not-a-uuid" }).success);
  assert(apiErrorResponseSchema.safeParse({ error: "Unauthorized", code: "UNAUTHENTICATED" }).success);
  assert(!apiErrorResponseSchema.safeParse({ error: "Bad", code: "OTHER" }).success);
  assert(!apiErrorResponseSchema.safeParse({ error: "Locked", code: "ORDER_HAS_TAX_DOCUMENT" }).success);
});
