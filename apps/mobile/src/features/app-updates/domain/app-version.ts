/**
 * `version` is the major.minor number of the installed APK, which an update never changes. `installed`
 * runs the code inside the APK; `updated` runs an update received afterwards.
 */
export type AppVersion =
  | Readonly<{ kind: "installed"; version: string }>
  | Readonly<{ kind: "updated"; version: string; publishedAt: Date }>;

export type AppUpdateError = Readonly<{ code: "UPDATE_UNAVAILABLE"; message: string }>;
