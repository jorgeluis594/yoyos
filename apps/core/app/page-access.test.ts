import { RouterContextProvider } from "react-router";
import { expect, test } from "vitest";
import { requireActionPermission, requirePageFeature, requirePagePermission } from "@core/app/page-access";
import { privateUserContext } from "@core/app/private-user-context";
import { permissionsOf } from "@core/src/features/users";
import { defineFeature } from "@core/src/features/business-features/domain/feature";

const context = new RouterContextProvider();
context.set(privateUserContext, { status: "ready", user: { id: "u", name: "Ana", emailVerified: true, companyId: "c" }, company: { id: "c", name: "Kira Store", country: "PE" }, permissions: permissionsOf("seller"), features: ["on_here"] });
const thrown = (run: () => void): unknown => { try { run(); } catch (error) { return error; } return null; };

test("a page guard lets the permission through and refuses the section without it", () => {
  expect(() => requirePagePermission(context, "orders.view")).not.toThrow();
  expect(thrown(() => requirePagePermission(context, "settings.manage"))).toMatchObject({ data: { reason: "section_forbidden" }, init: { status: 403 } });
});

test("a refused action returns to its page saying why, keeping the query", () => {
  const request = new Request("https://app.test/es-PE/orders/1?tab=pay", { method: "POST" });
  expect(() => requireActionPermission(context, request, "payments.record")).not.toThrow();
  const answer = thrown(() => requireActionPermission(context, request, "orders.cancel")) as Response;
  expect(answer.headers.get("location")).toBe("/es-PE/orders/1?tab=pay&denied=role");
});

test("a page of a feature that is off says so", () => {
  expect(() => requirePageFeature(context, defineFeature("on_here"))).not.toThrow();
  expect(thrown(() => requirePageFeature(context, defineFeature("off_here")))).toMatchObject({ data: { reason: "feature_off" } });
});
