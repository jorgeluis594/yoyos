import type { DeletionMarker, DeletionScope } from "@mobile/features/account-deletion/domain/deletion-marker";

/** `unsupported`: this build cannot do the step at all, so repeating it would never help. */
export type StepOutcome = "done" | "failed" | "unsupported";

/** What the phone keeps, one step per store. Every step can be repeated. */
export type DeviceSteps = Readonly<{
  unlinkWhatsApp: () => Promise<StepOutcome | "unconfirmed">;
  deleteWhatsAppDatabase: () => Promise<StepOutcome>;
  deleteWhatsAppState: () => Promise<StepOutcome>;
  runSignOutCleanups: () => Promise<StepOutcome>;
  deleteAccountData: (marker: DeletionMarker) => Promise<StepOutcome>;
}>;

export type ClearDeviceDependencies = DeviceSteps & Readonly<{ clearSession: () => Promise<StepOutcome> }>;

/** What the confirmation says. `cleared` is false when something may be left on the phone. */
export type DeletionOutcome = Readonly<{
  scope: DeletionScope;
  companyName: string | null;
  cleared: boolean;
  remoteLogoutUnconfirmed: boolean;
}>;

export type ClearDeviceResult = Readonly<{ outcome: DeletionOutcome; repeat: boolean }>;

/** Each step is awaited, and one that fails does not stop the others. `repeat` says whether trying again may help. */
export async function clearDevice(marker: DeletionMarker, dependencies: ClearDeviceDependencies): Promise<ClearDeviceResult> {
  const attempt = <T extends string>(step: () => Promise<T>) => step().catch(() => "failed" as const);
  const unlinked = await attempt(dependencies.unlinkWhatsApp);
  const results = [
    unlinked === "unconfirmed" ? "done" : unlinked,
    await attempt(dependencies.deleteWhatsAppDatabase),
    await attempt(dependencies.deleteWhatsAppState),
    await attempt(dependencies.runSignOutCleanups),
    await attempt(() => dependencies.deleteAccountData(marker)),
    await attempt(dependencies.clearSession),
  ];
  return {
    outcome: {
      scope: marker.scope, companyName: marker.companyName,
      cleared: results.every((result) => result === "done"),
      remoteLogoutUnconfirmed: unlinked === "unconfirmed",
    },
    repeat: results.includes("failed"),
  };
}
