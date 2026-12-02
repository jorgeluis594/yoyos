import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";

/** `stage` names the failing statement and `cause` the driver error; the composition logs both once and no caller shows them. */
export type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string; stage?: string; cause?: unknown }>;
export type StoredDataError = Readonly<{ code: "INVALID_STORED_DATA"; message: string; publicationId: SocialPublicationId }>;
export type NotFound = Readonly<{ code: "SOCIAL_PUBLICATION_NOT_FOUND"; message: string }>;
export type ProductNotFound = Readonly<{ code: "PRODUCT_NOT_FOUND"; message: string }>;
export type KeyViolation = Readonly<{ code: "ID_CONFLICT" | "PRODUCT_NOT_FOUND"; message: string }>;

export const socialPublicationNotFound: NotFound = { code: "SOCIAL_PUBLICATION_NOT_FOUND", message: "The publication does not exist." };

export const isPersistenceError = (error: Readonly<{ code?: string }>): error is PersistenceError => error.code === "PERSISTENCE_UNAVAILABLE";
