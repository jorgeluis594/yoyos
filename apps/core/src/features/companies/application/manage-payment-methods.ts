import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { checkImages, type ImageCheckFailure, type QrCheckContext, type QrCheckFailure } from "@core/src/features/companies/application/payment-qr";
import type { SellerAccess } from "@core/src/features/companies/application/list-payment-methods";
import {
  parseNewPaymentMethod, parsePaymentMethodChange, withPlace,
  type CompanyId, type DeletedPaymentMethod, type ImageId, type PaymentMethod, type PaymentMethodError, type PaymentMethodId, type PaymentMethodsReadError,
} from "@core/src/features/companies/domain/payment-method";

export type PaymentMethodsFailure = PaymentMethodsReadError;
type Failure<Code extends string> = Readonly<{ code: Code; message: string }>;
export type NameTaken = Failure<"PAYMENT_METHOD_NAME_TAKEN">;
/** The primary key of the method is already used: by this company (a retry) or by another one the row security hides. */
export type IdTaken = Failure<"PAYMENT_METHOD_ID_TAKEN">;
type QrRefused = Failure<"INVALID_PAYMENT_QR">;
type NotFound = Failure<"PAYMENT_METHOD_NOT_FOUND">;
type Changed = Failure<"PAYMENT_METHOD_CHANGED">;
/** The stored method travels with the answer so the client keeps the version it needs. */
export type AlreadyExists = Failure<"PAYMENT_METHOD_ALREADY_EXISTS"> & Readonly<{ method: PaymentMethod | null }>;

type Found = PaymentMethod | DeletedPaymentMethod | null;
const isDeleted = (found: PaymentMethod | DeletedPaymentMethod): found is DeletedPaymentMethod => "deletedAt" in found;
const failure = <Code extends string>(code: Code, message: string): Result<never, Failure<Code>> => err({ code, message });
const imageOf = (method: Pick<PaymentMethod, "kind"> & Partial<{ qrImageId: ImageId; imageId: ImageId | null }>): ImageId | null =>
  method.kind === "digital_wallet" ? method.qrImageId ?? null : method.kind === "bank_transfer" ? method.imageId ?? null : null;

/** The failure of reading a stored row or the database, as the writes see it. */
export type StorageFailure = PaymentMethodsFailure;

type Detect = (imageId: ImageId, context: QrCheckContext) => Promise<Result<"qr_found" | "no_qr", QrCheckFailure>>;
type ImageAvailable = (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, ImageCheckFailure>>;

/** The image must be the company's; a wallet's image must also hold a QR, which is read outside any transaction. */
async function checkImageAndQr(method: PaymentMethod, companyId: CompanyId, readQr: boolean, deps: Readonly<{ imageAvailable: ImageAvailable; detectQrCode: Detect }>): Promise<Result<null, ImageCheckFailure | QrCheckFailure | QrRefused>> {
  const image = imageOf(method);
  if (image === null) return ok(null);
  const available = await checkImages(companyId, [image], deps);
  if (!available.success || method.kind !== "digital_wallet" || !readQr) return available;
  const detected = await deps.detectQrCode(image, { companyId, stage: "save" });
  if (!detected.success) return detected;
  return detected.data === "qr_found" ? ok(null) : failure("INVALID_PAYMENT_QR", "Image does not hold a QR code");
}

// 5.2 createPaymentMethod
export type CreatePaymentMethodError = PaymentMethodError | ImageCheckFailure | QrCheckFailure | QrRefused | NameTaken | AlreadyExists
  | Failure<"PAYMENT_METHODS_LIMIT_REACHED"> | StorageFailure;
type TransactionOf<E extends AppError> = <T>(companyId: CompanyId, work: () => Promise<Result<T, E>>) => Promise<Result<T, E>>;
export type CreatePaymentMethodDependencies = Readonly<{
  findById: (id: PaymentMethodId, companyId: CompanyId) => Promise<Result<Found, StorageFailure>>;
  imageAvailable: ImageAvailable;
  detectQrCode: Detect;
  transaction: TransactionOf<StorageFailure | NameTaken | IdTaken | Failure<"PAYMENT_METHODS_LIMIT_REACHED">>;
  lockCompanyList: (companyId: CompanyId) => Promise<Result<null, StorageFailure>>;
  countCurrentAndLastPosition: (companyId: CompanyId) => Promise<Result<Readonly<{ count: number; lastPosition: number | null }>, StorageFailure>>;
  insert: (method: PaymentMethod, companyId: CompanyId) => Promise<Result<null, StorageFailure | NameTaken | IdTaken>>;
  limit: number;
  clock: () => Date;
}>;
export type CreatedPaymentMethod = Readonly<{ method: PaymentMethod; methodsCount: number }>;

/** The id was already saved: a current row answers with itself, a deleted one only says it exists. */
const alreadyExists = (found: PaymentMethod | DeletedPaymentMethod): Result<never, AlreadyExists> =>
  err({ code: "PAYMENT_METHOD_ALREADY_EXISTS", message: "The payment method was already saved", method: isDeleted(found) ? null : found });

export async function createPaymentMethod(input: unknown, access: SellerAccess, deps: CreatePaymentMethodDependencies): Promise<Result<CreatedPaymentMethod, CreatePaymentMethodError>> {
  const parsed = parseNewPaymentMethod(input);
  if (!parsed.success) return parsed;
  const existing = await deps.findById(parsed.data.id, access.companyId);
  if (!existing.success) return existing;
  if (existing.data) return alreadyExists(existing.data);
  const draft = withPlace(parsed.data, 0);
  const checked = await checkImageAndQr(draft, access.companyId, true, deps);
  if (!checked.success) return checked;
  const placed = await deps.transaction(access.companyId, async () => {
    const locked = await deps.lockCompanyList(access.companyId);
    if (!locked.success) return locked;
    const counted = await deps.countCurrentAndLastPosition(access.companyId);
    if (!counted.success) return counted;
    if (counted.data.count >= deps.limit) return failure("PAYMENT_METHODS_LIMIT_REACHED", "The company reached its payment methods limit");
    const method = withPlace(parsed.data, (counted.data.lastPosition ?? -1) + 1);
    const inserted = await deps.insert(method, access.companyId);
    return inserted.success ? ok({ method, methodsCount: counted.data.count + 1 }) : inserted;
  });
  if (placed.success) return placed;
  if (placed.error.code !== "PAYMENT_METHOD_ID_TAKEN") return err(placed.error);
  // A concurrent retry took the id (the transaction already rolled back): the stored row says whose it is. Another company's row is hidden and reads as missing.
  const reread = await deps.findById(parsed.data.id, access.companyId);
  if (!reread.success) return reread;
  return reread.data ? alreadyExists(reread.data) : failure("INVALID_PAYMENT_METHOD", "Invalid payment method");
}

// 5.3 updatePaymentMethod
export type UpdatePaymentMethodError = PaymentMethodError | ImageCheckFailure | QrCheckFailure | QrRefused | NameTaken | NotFound | Changed | StorageFailure;
export type UpdatePaymentMethodDependencies = Readonly<{
  findById: (id: PaymentMethodId, companyId: CompanyId) => Promise<Result<Found, StorageFailure>>;
  imageAvailable: ImageAvailable;
  detectQrCode: Detect;
  updateIfVersion: (method: PaymentMethod, expectedVersion: number, companyId: CompanyId) => Promise<Result<boolean, StorageFailure | NameTaken>>;
  clock: () => Date;
}>;
/** `qrRead` tells whether this edit read the wallet's image (a changed image), for the log. */
export type UpdatedPaymentMethod = Readonly<{ method: PaymentMethod; qrRead: boolean }>;

export async function updatePaymentMethod(input: unknown, access: SellerAccess & Readonly<{ id: PaymentMethodId }>, deps: UpdatePaymentMethodDependencies): Promise<Result<UpdatedPaymentMethod, UpdatePaymentMethodError>> {
  const found = await deps.findById(access.id, access.companyId);
  if (!found.success) return found;
  if (found.data === null) return failure("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
  // A deleted method answers as changed whenever the delete landed, so the client always shows «changed in another tab».
  if (isDeleted(found.data)) return failure("PAYMENT_METHOD_CHANGED", "The payment method changed since it was read");
  const current = found.data;
  const next = parsePaymentMethodChange(current, input);
  if (!next.success) return next;
  // An unchanged image already passed the check; images are immutable per id.
  const imageChanged = imageOf(next.data) !== imageOf(current);
  const checked = imageChanged ? await checkImageAndQr(next.data, access.companyId, true, deps) : ok(null);
  if (!checked.success) return checked;
  const updated = await deps.updateIfVersion(next.data, current.version, access.companyId);
  if (!updated.success) return updated;
  if (!updated.data) return failure("PAYMENT_METHOD_CHANGED", "The payment method changed since it was read");
  return ok({ method: next.data, qrRead: imageChanged && next.data.kind === "digital_wallet" });
}

// 5.4 setPaymentMethodVisibility
export type SetVisibilityError = PaymentMethodError | NotFound | Changed | StorageFailure;
export type SetVisibilityDependencies = Readonly<{
  /** One conditional UPDATE (current wallet or transfer) returning the row; null when no row matched. */
  setVisibility: (id: PaymentMethodId, visibleToBuyers: boolean, companyId: CompanyId) => Promise<Result<PaymentMethod | null, StorageFailure>>;
  findById: (id: PaymentMethodId, companyId: CompanyId) => Promise<Result<Found, StorageFailure>>;
}>;

export async function setPaymentMethodVisibility(input: Readonly<{ visibleToBuyers: boolean }>, access: SellerAccess & Readonly<{ id: PaymentMethodId }>, deps: SetVisibilityDependencies): Promise<Result<PaymentMethod, SetVisibilityError>> {
  const updated = await deps.setVisibility(access.id, input.visibleToBuyers, access.companyId);
  if (!updated.success) return updated;
  if (updated.data) return ok(updated.data);
  const found = await deps.findById(access.id, access.companyId);
  if (!found.success) return found;
  if (found.data === null) return failure("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
  // A deleted method answers as changed whenever the delete landed, so the client always shows «changed in another tab».
  if (isDeleted(found.data)) return failure("PAYMENT_METHOD_CHANGED", "The payment method changed since it was read");
  return found.data.kind === "cash" || found.data.kind === "card" ? failure("INVALID_PAYMENT_METHOD", "Cash and card are never shown to buyers") : failure("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
}

// 5.5 reorderPaymentMethods
export type ReorderPaymentMethodsError = Failure<"PAYMENT_METHODS_CHANGED"> | StorageFailure;
export type ReorderPaymentMethodsDependencies = Readonly<{
  transaction: TransactionOf<ReorderPaymentMethodsError>;
  lockCompanyList: (companyId: CompanyId) => Promise<Result<null, StorageFailure>>;
  currentIds: (companyId: CompanyId) => Promise<Result<readonly PaymentMethodId[], StorageFailure>>;
  writePositions: (ids: readonly PaymentMethodId[], companyId: CompanyId) => Promise<Result<null, StorageFailure>>;
  listCurrent: (companyId: CompanyId) => Promise<Result<readonly PaymentMethod[], StorageFailure>>;
}>;

/** Only an exact permutation of the current ids passes; the lock is held for one read, one write and the final read. */
export async function reorderPaymentMethods(input: Readonly<{ ids: readonly PaymentMethodId[] }>, access: SellerAccess, deps: ReorderPaymentMethodsDependencies): Promise<Result<readonly PaymentMethod[], ReorderPaymentMethodsError>> {
  return deps.transaction(access.companyId, async () => {
    const locked = await deps.lockCompanyList(access.companyId);
    if (!locked.success) return locked;
    const current = await deps.currentIds(access.companyId);
    if (!current.success) return current;
    const wanted = new Set(input.ids);
    if (wanted.size !== input.ids.length || input.ids.length !== current.data.length || current.data.some((id) => !wanted.has(id))) {
      return failure("PAYMENT_METHODS_CHANGED", "The payment methods changed since the list was read");
    }
    const written = await deps.writePositions(input.ids, access.companyId);
    return written.success ? deps.listCurrent(access.companyId) : written;
  });
}

// 5.6 deletePaymentMethod
export type DeletePaymentMethodError = NotFound | StorageFailure;
export type DeletePaymentMethodDependencies = Readonly<{
  /** One UPDATE setting `deletedAt` on a current row; the kind of the deleted method, or null when no current row matched. */
  softDelete: (id: PaymentMethodId, deletedAt: Date, companyId: CompanyId) => Promise<Result<Readonly<{ kind: PaymentMethod["kind"] }> | null, StorageFailure>>;
  findById: (id: PaymentMethodId, companyId: CompanyId) => Promise<Result<Found, StorageFailure>>;
  clock: () => Date;
}>;
/** `kind` is null when the method was already deleted: its row no longer says. */
export type DeletedPaymentMethodResult = Readonly<{ alreadyDeleted: boolean; kind: PaymentMethod["kind"] | null }>;

export async function deletePaymentMethod(access: SellerAccess & Readonly<{ id: PaymentMethodId }>, deps: DeletePaymentMethodDependencies): Promise<Result<DeletedPaymentMethodResult, DeletePaymentMethodError>> {
  const deleted = await deps.softDelete(access.id, deps.clock(), access.companyId);
  if (!deleted.success) return deleted;
  if (deleted.data) return ok({ alreadyDeleted: false, kind: deleted.data.kind });
  const found = await deps.findById(access.id, access.companyId);
  if (!found.success) return found;
  return found.data !== null && isDeleted(found.data) ? ok({ alreadyDeleted: true, kind: null }) : failure("PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
}
