import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { BudgetedReadError } from "@core/src/shared/infrastructure/budgeted-snapshot";
import type { StoredDataError } from "@core/src/features/social-publications/application/errors";
import { buildPublicationWeeks, planWeeks, type PublicationFact, type PublicationWeeks, type WeekBounds } from "@core/src/features/social-publications/domain/publication-weeks";

export type { PublicationFact };
export type PublicationWeeksAccess = Readonly<{ companyId: CompanyId; userId: string }>;
export type PublicationWeeksStep = "first_publication" | "first_message" | "publications" | "new_chats" | "sales";
/** `publicationId` is present when a stored publication is the invalid row; a chats or orders count that does not parse has none. */
type StepFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }> | Readonly<{ code: "INVALID_STORED_DATA"; message: string; publicationId?: StoredDataError["publicationId"] }>;
export type ReadPublicationWeeksError = (StepFailure | BudgetedReadError) & Readonly<{ step: PublicationWeeksStep }>;

export type ReadPublicationWeeksDependencies = Readonly<{
  snapshot: <T, E extends AppError>(work: () => Promise<Result<T, E>>) => Promise<Result<T, E | BudgetedReadError>>;
  firstPublicationStart: () => Promise<Result<Date | null, StepFailure>>;
  firstMessageReceivedAt: () => Promise<Result<Date | null, StepFailure>>;
  publicationsStartedBetween: (from: Date, before: Date) => Promise<Result<readonly PublicationFact[], StepFailure>>;
  countNewChatsPerBucket: (bounds: WeekBounds) => Promise<Result<readonly number[], StepFailure>>;
  countSalesPerBucket: (bounds: WeekBounds) => Promise<Result<readonly number[], StepFailure>>;
  clock: () => Date;
  timeZone: string;
}>;

/**
 * Everything is read inside one snapshot. The step that is running tags every failure, including a snapshot timeout.
 * A state other than `weeks` returns before any range read; nothing partial is ever returned.
 */
export async function readPublicationWeeks(_access: PublicationWeeksAccess, deps: ReadPublicationWeeksDependencies): Promise<Result<PublicationWeeks, ReadPublicationWeeksError>> {
  let step: PublicationWeeksStep = "first_publication";
  const run = async <T>(name: PublicationWeeksStep, read: () => Promise<Result<T, StepFailure>>): Promise<Result<T, StepFailure>> => { step = name; return read(); };

  const result = await deps.snapshot(async (): Promise<Result<PublicationWeeks, StepFailure>> => {
    const firstPublication = await run("first_publication", deps.firstPublicationStart);
    if (!firstPublication.success) return firstPublication;
    const firstMessage = await run("first_message", deps.firstMessageReceivedAt);
    if (!firstMessage.success) return firstMessage;
    const plan = planWeeks({ now: deps.clock(), firstPublicationStart: firstPublication.data, firstMessageReceivedAt: firstMessage.data, timeZone: deps.timeZone });
    if (plan.state !== "weeks") return ok(plan);
    const publications = await run("publications", () => deps.publicationsStartedBetween(plan.bounds[0]!, plan.bounds[plan.bounds.length - 1]!));
    if (!publications.success) return publications;
    const newChats = await run("new_chats", () => deps.countNewChatsPerBucket(plan.bounds));
    if (!newChats.success) return newChats;
    const sales = await run("sales", () => deps.countSalesPerBucket(plan.bounds));
    if (!sales.success) return sales;
    return ok(buildPublicationWeeks(plan, { publications: publications.data, newChats: newChats.data, sales: sales.data }));
  });
  return result.success ? result : err({ ...result.error, step });
}
