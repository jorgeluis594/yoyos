import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { LabelPrinter } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import type { CompanyId, UserId } from "@shared/identity";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { readLabelPrinter, saveLabelPrinter, type LabelPrinterAccess } from "@core/src/features/label-printer/application/label-printer";

const access: LabelPrinterAccess = { companyId: "c" as CompanyId, userId: "u" as UserId, permissions: ["orders.dispatch"], features: [] };
const surco = "surco" as BranchId;
const branchFor = async () => ok({ id: surco, name: "Surco", enabled: true });

test("answers no printer, not an error, for a store that never set one up", async () => {
  const result = await readLabelPrinter({ branchId: surco }, access, { branchFor, find: async () => ok(null) });
  expect(result).toEqual(ok({ branch: { id: surco, name: "Surco" }, printer: null }));
});

test("does not save a printer with a public address, even when the caller skips the contract", async () => {
  const save = vi.fn().mockResolvedValue(ok(null));
  const printer: LabelPrinter = { adapter: "tspl", model: "XP-420B", connection: { kind: "network", address: "8.8.8.8" as LocalNetworkAddress } };
  const result = await saveLabelPrinter({ branchId: surco, printer }, access, { branchFor, save });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_LABEL_PRINTER" } });
  expect(save).not.toHaveBeenCalled();
});
