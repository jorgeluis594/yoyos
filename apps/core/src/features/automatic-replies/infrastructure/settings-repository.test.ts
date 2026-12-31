import { expect, test, vi } from "vitest";
import type { CompanyId } from "@shared/identity";
import { findReplySettings } from "@core/src/features/automatic-replies/infrastructure/settings-repository";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@core/src/shared/infrastructure/persistance", () => ({ prisma: { automaticReplySettings: { findUnique } } }));

const companyId = "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11" as CompanyId;

test("a failure of the database driver answers unavailable, and any other error is thrown", async () => {
  findUnique.mockRejectedValueOnce(Object.assign(new Error("connection lost", { cause: { kind: "ConnectionClosed" } }), { name: "DriverAdapterError" }));
  expect(await findReplySettings(companyId)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });

  findUnique.mockRejectedValueOnce(new Error("bug"));
  await expect(findReplySettings(companyId)).rejects.toThrow("bug");
});
