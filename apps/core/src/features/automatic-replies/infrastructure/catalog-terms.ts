import { foldedText } from "@shared/comparable-text";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CatalogTerms } from "@core/src/features/automatic-replies/application/write-reply";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

const unavailable: Failure = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read the catalog terms" };
const comparable = (text: string) => foldedText(text).replace(/\s+/g, " ").trim();

/** Settles with `unavailable` as soon as the signal aborts, so a slow read never holds the job past it. */
function abortable<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T | null> {
  // Not started at all: a read nobody waits for would have no handler for its failure.
  if (signal.aborted) return Promise.resolve(null);
  const work = start();
  return new Promise((resolve, reject) => {
    const abort = () => resolve(null);
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * Every product name and option value of the company's catalog that appears in the text, without regard to case or accents, however short.
 * Read whole and matched here: a catalog is small, and a name that only the database could miss would be said unnoticed.
 */
export async function findCatalogTerms(companyId: CompanyId, text: string, signal: AbortSignal): Promise<Result<CatalogTerms, Failure>> {
  try {
    const read = await abortable(() => withTenantIsolation(companyId, () => Promise.all([
      prisma.product.findMany({ where: { companyId }, select: { name: true }, distinct: ["name"] }),
      prisma.productOptionValue.findMany({ where: { companyId }, select: { name: true }, distinct: ["name"] }),
    ])), signal);
    if (!read) return err(unavailable);
    const said = comparable(text);
    const present = (rows: readonly Readonly<{ name: string }>[]) => rows.map(({ name }) => name).filter((name) => said.includes(comparable(name)));
    return ok({ productNames: present(read[0]), values: present(read[1]) });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_find_catalog_terms", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_find_catalog_terms");
    return err(unavailable);
  }
}
