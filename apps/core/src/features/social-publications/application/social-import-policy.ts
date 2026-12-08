import type { HandlerPolicy } from "@core/src/shared/events/application/contracts";
import type { SocialAccountImportRequested } from "@core/src/features/social-publications/application/events";

/** Leaf module: event-handlers reads the policy while loading, before the handler composition exists. */
export const importSocialAccountVideosQueueId = "import-social-account-videos";
export const recordSocialAccountImportFailureId = "record-social-account-import-failure";

/** One attempt stops starting calls at this deadline; `expireInSeconds` (900) is the safety net behind it. */
export const socialImportDeadlineMs = 840_000;

const sevenDaysInSeconds = 7 * 24 * 3600;

/**
 * Imports of one company run one at a time in publication order; a failed job holds the company's key until its dead letter records the failure.
 * `retries` and `retryDelaySeconds` come from the environment (initial values 3 and 1 200: four attempts within about an hour).
 */
export function socialImportPolicy(
  retry: Readonly<{ retries: number; retryDelaySeconds: number }>,
  handlers: Pick<NonNullable<HandlerPolicy<SocialAccountImportRequested>["deadLetter"]>, "handler">,
): HandlerPolicy<SocialAccountImportRequested> {
  return {
    retries: retry.retries,
    retryDelaySeconds: retry.retryDelaySeconds,
    exponentialBackoff: false,
    concurrency: 2,
    expireInSeconds: 900,
    heartbeatSeconds: 30,
    deleteAfterSeconds: sevenDaysInSeconds,
    orderingKey: (payload) => payload.companyId,
    deadLetter: {
      id: recordSocialAccountImportFailureId,
      handler: handlers.handler,
      policy: { retries: 3, retryDelaySeconds: 30, exponentialBackoff: false, concurrency: 1, deleteAfterSeconds: sevenDaysInSeconds },
    },
  };
}
