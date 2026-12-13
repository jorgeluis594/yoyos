/** The pure pieces of a customer's identity, shared by core's customers domain and the JSON contracts. */

/** The personal documents that identify a customer. A tax identifier (RUC) is never one. */
export const customerDocumentTypes = ["national_id", "foreign_id", "passport"] as const;
export type CustomerDocumentTypeJson = (typeof customerDocumentTypes)[number];

export const stripSpaces = (value: string) => value.replace(/\s+/g, "");

/** Spaces removed and letters in uppercase, so equal documents compare equal. */
export const normalizeDocumentNumber = (value: string) => stripSpaces(value).toUpperCase();

/** A search text once spaces are removed: an optional "+" and 3 to 20 letters or digits. */
export const customerSearchPattern = /^\+?[A-Za-z0-9]{3,20}$/;
