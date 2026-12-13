import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import {
  createPaymentMethod, deletePaymentMethod, reorderPaymentMethods, setPaymentMethodVisibility, updatePaymentMethod,
  type CreatePaymentMethodDependencies, type DeletePaymentMethodDependencies, type ReorderPaymentMethodsDependencies, type SetVisibilityDependencies, type UpdatePaymentMethodDependencies,
} from "@core/src/features/companies/application/manage-payment-methods";
import type { CompanyId, ImageId, PaymentMethod, PaymentMethodId, PaymentMethodName } from "@core/src/features/companies/domain/payment-method";

const company = "00000000-0000-4000-8000-000000000001" as CompanyId;
const access = { companyId: company, userId: "user" };
const imageId = "00000000-0000-4000-8000-000000000009" as ImageId;
const otherImage = "00000000-0000-4000-8000-00000000000a" as ImageId;
const idA = "00000000-0000-4000-8000-000000000100" as PaymentMethodId;
const idB = "00000000-0000-4000-8000-000000000101" as PaymentMethodId;
const idC = "00000000-0000-4000-8000-000000000102" as PaymentMethodId;

const walletBody = (changes: Record<string, unknown> = {}) => ({ id: idA, kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true, provider: "Yape", holder: "Rosa", imageId, ...changes });
const transferBody = (changes: Record<string, unknown> = {}) => ({ id: idB, kind: "bank_transfer", name: "BCP", visibleToBuyers: true, bank: "BCP", holder: "Rosa", accountNumber: "0012", cci: null, imageId: null, ...changes });
const stored = (changes: Partial<PaymentMethod> = {}): PaymentMethod => ({ id: idA, kind: "digital_wallet", name: "Yape Rosa" as PaymentMethodName, position: 0, version: 2, visibleToBuyers: true,
  provider: "Yape", walletProvider: "yape", holder: "Rosa", qrImageId: imageId, ...changes }) as PaymentMethod;

const down = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };

function createDeps(changes: Partial<CreatePaymentMethodDependencies> = {}) {
  const inserted: PaymentMethod[] = [];
  const deps: CreatePaymentMethodDependencies = {
    findById: async () => ok(null), imageAvailable: async () => ok(true), detectQrCode: vi.fn(async () => ok("qr_found" as const)),
    transaction: async (_companyId, work) => work(), lockCompanyList: async () => ok(null),
    countCurrentAndLastPosition: async () => ok({ count: 2, lastPosition: 5 }),
    insert: async (method) => { inserted.push(method); return ok(null); }, limit: 20, clock: () => new Date("2026-12-13T10:00:00.000Z"), ...changes };
  return { deps, inserted };
}

test("creates a wallet only after its image is read as a QR", async () => {
  const order: string[] = [];
  const { deps, inserted } = createDeps({
    detectQrCode: async () => { order.push("qr"); return ok("qr_found"); }, transaction: async (_c, work) => { order.push("transaction"); return work(); } });
  const result = await createPaymentMethod(walletBody(), access, { ...deps, insert: async (method, companyId) => { order.push("insert"); return ok(await deps.insert(method, companyId)).data; } });
  expect(result).toMatchObject({ success: true, data: { method: { id: idA, kind: "digital_wallet", walletProvider: "yape" }, methodsCount: 3 } });
  expect(order).toEqual(["qr", "transaction", "insert"]);
  expect(inserted).toHaveLength(1);
});

test("refuses a wallet whose image holds no QR and saves nothing", async () => {
  const insert = vi.fn(async () => ok(null));
  const { deps } = createDeps({ detectQrCode: async () => ok("no_qr"), insert });
  expect(await createPaymentMethod(walletBody(), access, deps)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_QR" } });
  expect(insert).not.toHaveBeenCalled();
});

test("refuses a wallet whose image is not available to the company and a checker that is down", async () => {
  expect(await createPaymentMethod(walletBody(), access, createDeps({ imageAvailable: async () => ok(false) }).deps)).toMatchObject({ success: false, error: { code: "INVALID_IMAGE" } });
  expect(await createPaymentMethod(walletBody(), access, createDeps({ detectQrCode: async () => err({ code: "QR_CHECK_UNAVAILABLE", message: "down" }) }).deps))
    .toMatchObject({ success: false, error: { code: "QR_CHECK_UNAVAILABLE" } });
});

test("answers already exists without reading the QR again when the id was saved", async () => {
  const detectQrCode = vi.fn(async () => ok("qr_found" as const));
  const { deps } = createDeps({ findById: async () => ok(stored()), detectQrCode });
  expect(await createPaymentMethod(walletBody(), access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_ALREADY_EXISTS", method: { id: idA } } });
  expect(detectQrCode).not.toHaveBeenCalled();
  const deleted = createDeps({ findById: async () => ok({ id: idA, deletedAt: new Date() }) }).deps;
  expect(await createPaymentMethod(walletBody(), access, deleted)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_ALREADY_EXISTS" } });
});

test("refuses a create at the limit of current methods", async () => {
  const insert = vi.fn(async () => ok(null));
  const { deps } = createDeps({ countCurrentAndLastPosition: async () => ok({ count: 20, lastPosition: 19 }), insert });
  expect(await createPaymentMethod(transferBody(), access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHODS_LIMIT_REACHED" } });
  expect(insert).not.toHaveBeenCalled();
});

test("adds a new method after the last position", async () => {
  const { deps, inserted } = createDeps();
  await createPaymentMethod(transferBody(), access, deps);
  expect(inserted).toMatchObject([{ id: idB, position: 6, version: 1 }]);
  const first = createDeps({ countCurrentAndLastPosition: async () => ok({ count: 0, lastPosition: null }) });
  await createPaymentMethod(transferBody(), access, first.deps);
  expect(first.inserted).toMatchObject([{ position: 0 }]);
});

test("keeps a cash method hidden and reads no image for it", async () => {
  const { deps, inserted } = createDeps();
  await createPaymentMethod({ id: idC, kind: "cash", name: "Efectivo", visibleToBuyers: true }, access, deps);
  expect(inserted).toMatchObject([{ kind: "cash" }]);
  expect(deps.detectQrCode).not.toHaveBeenCalled();
});

test("answers name taken when the name key is already used by a current method", async () => {
  const { deps } = createDeps({ insert: async () => err({ code: "PAYMENT_METHOD_NAME_TAKEN", message: "taken" }) });
  expect(await createPaymentMethod(transferBody(), access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NAME_TAKEN" } });
});

test("answers already exists with the stored method when a concurrent retry took the id", async () => {
  let reads = 0;
  const { deps } = createDeps({ findById: async () => ok(reads++ === 0 ? null : stored()), insert: async () => err({ code: "PAYMENT_METHOD_ID_TAKEN", message: "id" }) });
  expect(await createPaymentMethod(walletBody(), access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_ALREADY_EXISTS", method: { id: idA } } });
});

test("answers invalid input when the created id is taken by a row the company cannot see", async () => {
  const { deps } = createDeps({ insert: async () => err({ code: "PAYMENT_METHOD_ID_TAKEN", message: "id" }) });
  expect(await createPaymentMethod(transferBody(), access, deps)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
});

test("refuses an invalid body and passes a storage failure through", async () => {
  expect(await createPaymentMethod({ ...transferBody(), accountNumber: "" }, access, createDeps().deps)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
  expect(await createPaymentMethod(transferBody(), access, createDeps({ lockCompanyList: async () => err(down) }).deps)).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

function updateDeps(current: PaymentMethod | { id: PaymentMethodId; deletedAt: Date } | null, changes: Partial<UpdatePaymentMethodDependencies> = {}) {
  const updates: [PaymentMethod, number][] = [];
  const deps: UpdatePaymentMethodDependencies = {
    findById: async () => ok(current), imageAvailable: async () => ok(true), detectQrCode: vi.fn(async () => ok("qr_found" as const)),
    updateIfVersion: async (method, expected) => { updates.push([method, expected]); return ok(true); }, clock: () => new Date("2026-12-13T10:00:00.000Z"), ...changes };
  return { deps, updates };
}
const walletChange = Object.fromEntries(Object.entries(walletBody()).filter(([key]) => key !== "id"));

test("updates a wallet without reading its unchanged QR even when the checker is unavailable", async () => {
  const { deps, updates } = updateDeps(stored(), { detectQrCode: async () => err({ code: "QR_CHECK_UNAVAILABLE", message: "down" }) });
  const result = await updatePaymentMethod({ ...walletChange, version: 2, name: "Yape Rosita" }, { ...access, id: idA }, deps);
  expect(result).toMatchObject({ success: true, data: { method: { name: "Yape Rosita", version: 3 }, qrRead: false } });
  expect(updates[0]?.[1]).toBe(2);
});

test("reads the QR of a wallet whose image changed", async () => {
  const { deps } = updateDeps(stored());
  const result = await updatePaymentMethod({ ...walletChange, version: 2, imageId: otherImage }, { ...access, id: idA }, deps);
  expect(result).toMatchObject({ success: true, data: { qrRead: true } });
  expect(deps.detectQrCode).toHaveBeenCalledOnce();
  const none = updateDeps(stored(), { detectQrCode: async () => ok("no_qr") });
  expect(await updatePaymentMethod({ ...walletChange, version: 2, imageId: otherImage }, { ...access, id: idA }, none.deps)).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_QR" } });
  expect(none.updates).toEqual([]);
});

test("refuses an update whose version is not the stored one", async () => {
  const { deps, updates } = updateDeps(stored());
  expect(await updatePaymentMethod({ ...walletChange, version: 1 }, { ...access, id: idA }, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_CHANGED" } });
  expect(updates).toEqual([]);
  const lost = updateDeps(stored(), { updateIfVersion: async () => ok(false) });
  expect(await updatePaymentMethod({ ...walletChange, version: 2 }, { ...access, id: idA }, lost.deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_CHANGED" } });
});

test("refuses an update that changes the kind", async () => {
  const transferChange = Object.fromEntries(Object.entries(transferBody()).filter(([key]) => key !== "id"));
  expect(await updatePaymentMethod({ ...transferChange, version: 2 }, { ...access, id: idA }, updateDeps(stored()).deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_KIND_CHANGED" } });
});

test("answers not found for an unknown method, changed for a deleted one and name taken on a duplicated name", async () => {
  expect(await updatePaymentMethod({ ...walletChange, version: 2 }, { ...access, id: idA }, updateDeps(null).deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND" } });
  expect(await updatePaymentMethod({ ...walletChange, version: 2 }, { ...access, id: idA }, updateDeps({ id: idA, deletedAt: new Date() }).deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_CHANGED" } });
  const taken = updateDeps(stored(), { updateIfVersion: async () => err({ code: "PAYMENT_METHOD_NAME_TAKEN", message: "taken" }) });
  expect(await updatePaymentMethod({ ...walletChange, version: 2 }, { ...access, id: idA }, taken.deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NAME_TAKEN" } });
});

function visibilityDeps(updated: PaymentMethod | null, found: PaymentMethod | { id: PaymentMethodId; deletedAt: Date } | null = null): SetVisibilityDependencies {
  return { setVisibility: async () => ok(updated), findById: async () => ok(found) };
}

test("refuses showing a cash method to buyers and answers changed for a deleted method", async () => {
  const cash = { id: idC, kind: "cash", name: "Efectivo", position: 0, version: 1 } as PaymentMethod;
  expect(await setPaymentMethodVisibility({ visibleToBuyers: true }, { ...access, id: idC }, visibilityDeps(null, cash))).toMatchObject({ success: false, error: { code: "INVALID_PAYMENT_METHOD" } });
  expect(await setPaymentMethodVisibility({ visibleToBuyers: true }, { ...access, id: idA }, visibilityDeps(null, { id: idA, deletedAt: new Date() }))).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_CHANGED" } });
  expect(await setPaymentMethodVisibility({ visibleToBuyers: true }, { ...access, id: idA }, visibilityDeps(null, null))).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND" } });
  expect(await setPaymentMethodVisibility({ visibleToBuyers: false }, { ...access, id: idA }, visibilityDeps(stored({ version: 3 })))).toMatchObject({ success: true, data: { version: 3 } });
});

function reorderDeps(current: readonly PaymentMethodId[], changes: Partial<ReorderPaymentMethodsDependencies> = {}) {
  const written: (readonly PaymentMethodId[])[] = [];
  const deps: ReorderPaymentMethodsDependencies = {
    transaction: async (_companyId, work) => work(), lockCompanyList: async () => ok(null), currentIds: async () => ok(current),
    writePositions: async (order) => { written.push(order); return ok(null); }, listCurrent: async () => ok([]), ...changes };
  return { deps, written };
}

test("rewrites every position in the new order when the ids are exactly the current ones", async () => {
  const { deps, written } = reorderDeps([idA, idB, idC]);
  expect(await reorderPaymentMethods({ ids: [idC, idA, idB] }, access, deps)).toMatchObject({ success: true });
  expect(written).toEqual([[idC, idA, idB]]);
});

test("refuses a reorder whose ids differ from the current methods", async () => {
  for (const order of [[idA, idB], [idA, idB, idC, "x" as PaymentMethodId], [idA, idB, "x" as PaymentMethodId]]) {
    const { deps, written } = reorderDeps([idA, idB, idC]);
    expect(await reorderPaymentMethods({ ids: order }, access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHODS_CHANGED" } });
    expect(written).toEqual([]);
  }
});

test("refuses a reorder that repeats an id", async () => {
  const { deps, written } = reorderDeps([idA, idB, idC]);
  expect(await reorderPaymentMethods({ ids: [idA, idA, idB] }, access, deps)).toMatchObject({ success: false, error: { code: "PAYMENT_METHODS_CHANGED" } });
  expect(written).toEqual([]);
});

function deleteDeps(softDelete: Result<{ kind: PaymentMethod["kind"] } | null, { code: "PERSISTENCE_UNAVAILABLE"; message: string }>, found: PaymentMethod | { id: PaymentMethodId; deletedAt: Date } | null = null): DeletePaymentMethodDependencies {
  return { softDelete: async () => softDelete, findById: async () => ok(found), clock: () => new Date() };
}

test("answers done when deleting an already deleted method", async () => {
  expect(await deletePaymentMethod({ ...access, id: idA }, deleteDeps(ok({ kind: "digital_wallet" })))).toEqual(ok({ alreadyDeleted: false, kind: "digital_wallet" }));
  expect(await deletePaymentMethod({ ...access, id: idA }, deleteDeps(ok(null), { id: idA, deletedAt: new Date() }))).toEqual(ok({ alreadyDeleted: true, kind: null }));
  expect(await deletePaymentMethod({ ...access, id: idA }, deleteDeps(ok(null), null))).toMatchObject({ success: false, error: { code: "PAYMENT_METHOD_NOT_FOUND" } });
});
