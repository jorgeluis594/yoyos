import { err } from "@shared/functional";
import type { Result } from "@shared/result";

/**
 * The write use cases of the list (create, edit, visibility, reorder, delete) arrive with the management API. Until then each one answers
 * PERSISTENCE_UNAVAILABLE and no route mounts them, so the `companyPaymentMethods` facade already has its final shape.
 */
export type ManagePaymentMethodsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
const notAvailable = (): Promise<Result<never, ManagePaymentMethodsError>> =>
  Promise.resolve(err({ code: "PERSISTENCE_UNAVAILABLE", message: "Managing payment methods is not available yet" }));

export const createPaymentMethod = notAvailable;
export const updatePaymentMethod = notAvailable;
export const setPaymentMethodVisibility = notAvailable;
export const reorderPaymentMethods = notAvailable;
export const deletePaymentMethod = notAvailable;
