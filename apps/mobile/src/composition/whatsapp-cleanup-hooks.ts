import type { StepOutcome } from "@mobile/features/account-deletion/application/clear-device";

export type UnlinkResult = StepOutcome | "unconfirmed";
export type WhatsAppCleanup = Readonly<{
  unlink: () => Promise<UnlinkResult>;
  deleteDatabase: () => Promise<void>;
}>;

let bound: WhatsAppCleanup | null = null;

/** WhatsApp's part of clearing the phone. Bound by `whatsapp-runtime.ts`, which needs the auth module and so cannot be imported by it. */
export const whatsAppCleanup: WhatsAppCleanup = {
  unlink: async () => (bound ? bound.unlink() : "failed"),
  deleteDatabase: async () => {
    if (!bound) throw new Error("WhatsApp clean-up is not bound");
    await bound.deleteDatabase();
  },
};

export function bindWhatsAppCleanup(cleanup: WhatsAppCleanup): void {
  bound = cleanup;
}
