import { err, ok } from "@shared/functional";
import { checkLabelPrinter, type LabelPrinter, type PrinterIdentity } from "@shared/label-printer";
import { parseLocalNetworkAddress, type LocalNetworkAddress } from "@shared/local-network-address";
import type { Result } from "@shared/result";
import type { WorkplaceAccess } from "@core/src/features/branches/application/load-workplaces";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { BranchRefusal } from "@core/src/features/branches/domain/workplaces";

export type LabelPrinterAccess = WorkplaceAccess;
export type LabelPrinterState = Readonly<{ branch: Readonly<{ id: BranchId; name: string }> | null; printer: LabelPrinter | null }>;
export type LabelPrinterFailure = BranchRefusal | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type InvalidStorePrinter = Readonly<{ code: "INVALID_LABEL_PRINTER"; message: string }>;

type StoreBranch = Readonly<{ id: BranchId; name: string; enabled: boolean }>;

export type ReadLabelPrinterDependencies = Readonly<{
  /** `saleBranch` over the person's workplaces. */
  branchFor: (named: BranchId | null, access: LabelPrinterAccess) => Promise<Result<StoreBranch, LabelPrinterFailure>>;
  find: (branchId: BranchId) => Promise<Result<LabelPrinter | null, LabelPrinterFailure>>;
}>;
export type SaveLabelPrinterDependencies = Pick<ReadLabelPrinterDependencies, "branchFor"> & Readonly<{
  save: (branchId: BranchId, printer: LabelPrinter) => Promise<Result<null, LabelPrinterFailure>>;
}>;
export type RefreshLabelPrinterAddressDependencies = Pick<ReadLabelPrinterDependencies, "branchFor"> & Readonly<{
  /** False when the branch has another printer or none by now. */
  updateAddress: (branchId: BranchId, identity: PrinterIdentity, address: LocalNetworkAddress) => Promise<Result<boolean, LabelPrinterFailure>>;
}>;

const invalidPrinter = (message: string) => err<InvalidStorePrinter>({ code: "INVALID_LABEL_PRINTER", message });

/** With the feature off no client names a branch, so none is answered. */
const stateOf = (branch: StoreBranch, printer: LabelPrinter | null): LabelPrinterState =>
  ({ branch: branch.enabled ? { id: branch.id, name: branch.name } : null, printer });

export async function readLabelPrinter(input: Readonly<{ branchId: BranchId | null }>, access: LabelPrinterAccess,
  deps: ReadLabelPrinterDependencies): Promise<Result<LabelPrinterState, LabelPrinterFailure>> {
  const branch = await deps.branchFor(input.branchId, access);
  if (!branch.success) return branch;
  const found = await deps.find(branch.data.id);
  return found.success ? ok(stateOf(branch.data, found.data)) : found;
}

/** The last save stays: two phones that save at once both succeed. */
export async function saveLabelPrinter(input: Readonly<{ branchId: BranchId | null; printer: LabelPrinter }>, access: LabelPrinterAccess,
  deps: SaveLabelPrinterDependencies): Promise<Result<LabelPrinterState, LabelPrinterFailure | InvalidStorePrinter>> {
  const checked = checkLabelPrinter(input.printer);
  if (!checked.success) return checked;
  const { connection } = checked.data;
  if (connection.kind !== "bluetooth" && !parseLocalNetworkAddress(connection.address).success) return invalidPrinter("Address is not in a local network");
  const branch = await deps.branchFor(input.branchId, access);
  if (!branch.success) return branch;
  const saved = await deps.save(branch.data.id, checked.data);
  return saved.success ? ok(stateOf(branch.data, checked.data)) : saved;
}

export async function refreshLabelPrinterAddress(input: Readonly<{ branchId: BranchId | null; identity: PrinterIdentity; address: LocalNetworkAddress }>,
  access: LabelPrinterAccess, deps: RefreshLabelPrinterAddressDependencies):
  Promise<Result<Readonly<{ updated: boolean }>, LabelPrinterFailure | InvalidStorePrinter>> {
  if (!parseLocalNetworkAddress(input.address).success) return invalidPrinter("Address is not in a local network");
  const branch = await deps.branchFor(input.branchId, access);
  if (!branch.success) return branch;
  const updated = await deps.updateAddress(branch.data.id, input.identity, input.address);
  return updated.success ? ok({ updated: updated.data }) : updated;
}
