import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatPendingsApi, PendingsApiError } from "@mobile/features/whatsapp/application/ports";
import type { SeenChanges } from "@mobile/features/whatsapp/domain/chat-pendings";

type Target = Readonly<{ messageId: string; pendingId: string; revision: string }>;

/** One write of a seller, with the id that makes repeating it safe. */
export type PendingWrite =
  | Target & Readonly<{ kind: "add"; resolutionId: string; variantId: string; quantity: number; seen: SeenChanges | null;
    /** How the variant is named to the seller; core does not receive it. */
    label: string }>
  | Target & Readonly<{ kind: "decline"; resolutionId: string }>
  | Target & Readonly<{ kind: "ask"; askId: string; productId: string | null }>
  | Readonly<{ kind: "undo"; resolutionId: string }>;

export type PendingWriteOutcome =
  /** `question` comes only with a saved ask. */
  | Readonly<{ kind: "saved"; question: string | null }>
  | Readonly<{ kind: "in_doubt" }>
  /** Nothing was written: the request never reached core, or core never looked at it. */
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "refused"; error: PendingsApiError }>;

type Repeat = <T>(attempt: () => Promise<Result<T, PendingsApiError>>, options: Readonly<{ onInDoubt: () => void }>) => Promise<Result<T, PendingsApiError>>;

export type ResolvePendingDeps = Readonly<{
  api: Omit<ChatPendingsApi, "read">;
  repeat: Repeat;
  afterFailure: (code: string, wasInDoubt: boolean) => "in_doubt" | "not_sent" | "refused";
}>;

/** Add, decline, ask and undo. A lost answer is repeated with the same id; `wasInDoubt` is true for «Comprobar de nuevo». */
export function resolvePending(deps: ResolvePendingDeps) {
  const attempt = async (write: PendingWrite): Promise<Result<string | null, PendingsApiError>> => {
    if (write.kind === "ask") {
      const answer = await deps.api.ask(write);
      return answer.success ? ok(answer.data.question) : err(answer.error);
    }
    const answer = write.kind === "add" ? await deps.api.add(write) : write.kind === "decline" ? await deps.api.decline(write) : await deps.api.undo(write.resolutionId);
    return answer.success ? ok(null) : err(answer.error);
  };
  return async (write: PendingWrite, wasInDoubt: boolean, onInDoubt: () => void): Promise<PendingWriteOutcome> => {
    let doubted = wasInDoubt;
    const result = await deps.repeat(async () => {
      const answer = await attempt(write);
      if (!answer.success && deps.afterFailure(answer.error.code, false) === "in_doubt") doubted = true;
      return answer;
    }, { onInDoubt });
    if (result.success) return { kind: "saved", question: result.data };
    const left = deps.afterFailure(result.error.code, doubted);
    return left === "refused" ? { kind: "refused", error: result.error } : { kind: left };
  };
}
