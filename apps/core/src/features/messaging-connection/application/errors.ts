/** `stage` names the failing statement. The driver error is not carried: it could hold the number, which no log may have. */
export type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string; stage?: string; cause?: unknown }>;
export type InvalidStoredConnection = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;
export type NumberTaken = Readonly<{ code: "NUMBER_TAKEN"; message: string }>;
