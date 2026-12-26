/** `installed` is the version inside the APK; `updated` is one received afterwards. */
export type AppVersion =
  | Readonly<{ kind: "installed"; build: string }>
  | Readonly<{ kind: "updated"; build: string; updateId: string; publishedAt: Date }>;

export type AppUpdateError = Readonly<{ code: "UPDATE_UNAVAILABLE"; message: string }>;
