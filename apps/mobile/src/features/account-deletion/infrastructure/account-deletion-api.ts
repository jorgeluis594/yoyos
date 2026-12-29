import { err, ok } from "@shared/functional";
import { checkAccountDeletionResponseSchema } from "@shared/contracts/account-deletion";
import type { CheckAccountExists } from "@mobile/features/account-deletion/application/settle-deletion";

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
