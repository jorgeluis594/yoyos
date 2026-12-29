import { err, ok } from "@shared/functional";
import {
  checkAccountDeletionResponseSchema, deleteAccountResponseSchema, deletionPreviewSchema, type DeleteAccountRequest, type DeletionPreview,
} from "@shared/contracts/account-deletion";
import type { Result } from "@shared/result";
import type { CheckAccountExists } from "@mobile/features/account-deletion/application/settle-deletion";
import type { ConfirmAnswer, RefusalReason } from "@mobile/features/account-deletion/domain/deletion-attempt";
import type { TransportError } from "@mobile/shared/application/transport-error";

/** The app waits on this before it starts or signs in, so it gives up soon. */
export const checkTimeoutMs = 10_000;

/** `POST /api/account-deletion/check`, without a session. Anything but a valid `200` is no answer. */
export function createAccountExistsCheck(fetcher: typeof fetch, coreUrl: string, timeoutMs = checkTimeoutMs): CheckAccountExists {
  const noAnswer = () => err({ code: "NO_ANSWER" as const, message: "Cannot check the account" });
  return async (userId) => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error("Timed out")); }, timeoutMs);
    });
    const ask = async () => {
      const response = await fetcher(`${coreUrl}/api/account-deletion/check`, {
        method: "POST", credentials: "omit", signal: controller.signal,
        headers: { "content-type": "application/json" }, body: JSON.stringify({ userId }),
      });
      if (response.status !== 200) return noAnswer();
      const parsed = checkAccountDeletionResponseSchema.safeParse(await response.json());
      return parsed.success ? ok(parsed.data.exists) : noAnswer();
    };
    try { return await Promise.race([ask(), timeout]); }
    catch { return noAnswer(); }
    finally { clearTimeout(timer); }
  };
}

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** How long the confirmation is waited for before it counts as lost. */
export const confirmTimeoutMs = 15_000;

/** `ended`: the account or its session is gone, so the access has to be read again. */
export type PreviewError = Readonly<{ code: "ACCOUNT_ENDED" | "UNAVAILABLE"; message: string }>;

/** Only these say that nothing was deleted. Any other status leaves it unknown. */
const refusals: Readonly<Record<number, RefusalReason>> = {
  400: "other", 403: "email_unverified", 409: "scope_changed", 422: "password", 429: "too_many",
};

/** `GET` and `POST /api/account-deletion`, with the session of the person. */
export function createAccountDeletionApi(request: Request, timeoutMs = confirmTimeoutMs) {
  return {
    preview: async (): Promise<Result<DeletionPreview, PreviewError>> => {
      const response = await request("/api/account-deletion");
      if (!response.success) {
        const ended = response.error.http?.status === 410 || response.error.code === "UNAUTHENTICATED";
        return err({ code: ended ? "ACCOUNT_ENDED" : "UNAVAILABLE", message: response.error.message });
      }
      const parsed = deletionPreviewSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err({ code: "UNAVAILABLE", message: "Server returned an invalid preview" });
    },
    confirm: async (input: DeleteAccountRequest): Promise<ConfirmAnswer> => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<ConfirmAnswer>((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve({ kind: "unknown" }); }, timeoutMs);
      });
      const send = async (): Promise<ConfirmAnswer> => {
        const response = await request("/api/account-deletion", {
          method: "POST", signal: controller.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(input),
        });
        if (response.success) return deleteAccountResponseSchema.safeParse(response.data).success ? { kind: "deleted" } : { kind: "unknown" };
        const status = response.error.http?.status ?? 0;
        if (status === 410) return { kind: "gone" };
        const reason = refusals[status];
        return reason ? { kind: "refused", reason } : { kind: "unknown" };
      };
      try { return await Promise.race([send(), timeout]); }
      catch { return { kind: "unknown" }; }
      finally { clearTimeout(timer); }
    },
  };
}
