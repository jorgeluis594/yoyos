import { err, ok } from "@shared/functional";
import type { LabelPrinter, PrinterIdentity } from "@shared/label-printer";
import type { LocalNetworkAddress } from "@shared/local-network-address";
import { branches, saleBranch } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import {
  readLabelPrinter, refreshLabelPrinterAddress, saveLabelPrinter, type LabelPrinterAccess, type ReadLabelPrinterDependencies,
} from "@core/src/features/label-printer/application/label-printer";
import { findLabelPrinter, saveStoredLabelPrinter, updateStoredPrinterAddress } from "@core/src/features/label-printer/infrastructure/label-printer-repository";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

const branchFor: ReadLabelPrinterDependencies["branchFor"] = async (named, access) => {
  const workplaces = await branches.loadWorkplaces(access);
  if (!workplaces.success) return workplaces;
  const branch = saleBranch(named, workplaces.data);
  return branch.success ? ok({ id: branch.data.id, name: branch.data.name, enabled: workplaces.data.enabled }) : err(branch.error);
};

export const labelPrinters = {
  read: (branchId: BranchId | null, access: LabelPrinterAccess) => withTenantIsolation(access.companyId, () =>
    readLabelPrinter({ branchId }, access, { branchFor, find: findLabelPrinter })),
  save: (branchId: BranchId | null, printer: LabelPrinter, access: LabelPrinterAccess) => withTenantIsolation(access.companyId, () =>
    saveLabelPrinter({ branchId, printer }, access, { branchFor, save: async (id, value) => {
      const saved = await saveStoredLabelPrinter(id, value);
      if (saved.success) log.info({ event: "label_printer_saved", companyId: access.companyId, userId: access.userId, branchId: id,
        adapter: value.adapter, connectionKind: value.connection.kind }, "label_printer_saved");
      return saved;
    } })),
  refreshAddress: (branchId: BranchId | null, identity: PrinterIdentity, address: LocalNetworkAddress, access: LabelPrinterAccess) =>
    withTenantIsolation(access.companyId, () => refreshLabelPrinterAddress({ branchId, identity, address }, access, {
      branchFor, updateAddress: async (id, printerIdentity, newAddress) => {
        const updated = await updateStoredPrinterAddress(id, printerIdentity, newAddress);
        if (!updated.success) return updated;
        if (updated.data) log.info({ event: "label_printer_address_updated", companyId: access.companyId, userId: access.userId,
          branchId: id, adapter: updated.data }, "label_printer_address_updated");
        return ok(updated.data !== null);
      } })),
};
