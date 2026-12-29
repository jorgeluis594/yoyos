import { z } from "zod";
import type { SocialConnectionState } from "@core/src/features/social-publications/domain/social-account-connection";

const displayName = z.string().min(1);
const instant = z.iso.datetime();

export const socialConnectionJsonSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("unreadable") }),
  z.object({ state: z.literal("not_connected") }),
  z.object({ state: z.literal("reconnect"), displayName }),
  z.object({
    state: z.literal("connected"),
    displayName,
    import: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("first_running") }),
      z.object({ kind: z.literal("first_failed") }),
      z.object({ kind: z.literal("updated"), at: instant }),
      z.object({ kind: z.literal("update_failed"), lastSucceededAt: instant }),
    ]),
  }),
]);

export type SocialConnectionJson = z.infer<typeof socialConnectionJsonSchema>;

/** The domain state as the loader's JSON: instants travel as ISO text and the screen formats them in `salesTimeZone`. `unreadable` never comes from the domain. */
export function toSocialConnectionJson(state: SocialConnectionState): SocialConnectionJson {
  if (state.kind === "not_connected") return { state: "not_connected" };
  if (state.kind === "reconnect") return { state: "reconnect", displayName: state.displayName };
  const { import: imported } = state;
  if (imported.kind === "updated") return { state: "connected", displayName: state.displayName, import: { kind: "updated", at: imported.at.toISOString() } };
  if (imported.kind === "update_failed") return { state: "connected", displayName: state.displayName, import: { kind: "update_failed", lastSucceededAt: imported.lastSucceededAt.toISOString() } };
  return { state: "connected", displayName: state.displayName, import: { kind: imported.kind } };
}

/** What the return from the network can say; it travels as `?connection=<result>` and an unknown value shows nothing. */
export const connectResultSchema = z.enum(["connected", "cancelled", "permission_missing", "expired", "failed"]);
export type ConnectResult = z.infer<typeof connectResultSchema>;
/** The action's own answer, shown in the same place as a return result. */
export type ConnectResultCode = ConnectResult | "start_failed";

export function parseConnectResult(value: string | null): ConnectResult | null {
  const parsed = connectResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The action's answers; a successful connect is a redirect to the network, never data. */
export const socialConnectionActionDataSchema = z.discriminatedUnion("intent", [
  z.object({ intent: z.literal("connect"), result: z.literal("start_failed") }),
  z.object({ intent: z.literal("disconnect"), result: z.enum(["disconnected", "failed"]) }),
]);
export type SocialConnectionActionData = z.infer<typeof socialConnectionActionDataSchema>;
