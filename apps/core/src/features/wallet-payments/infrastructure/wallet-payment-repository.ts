import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { currencies, type Currency, type Money } from "@shared/money";
import { isCountry, type Country } from "@shared/country";
import { walletProviderSchema } from "@shared/wallet-providers";
import { log } from "@core/src/shared/infrastructure/logger";
import { getCompanyId, inActiveTransaction, prisma, requireActiveTransaction, systemPrisma, withinSavepoint } from "@core/src/shared/infrastructure/persistance";
import { classifyPersistenceFailure, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { readSenderKey } from "@core/src/features/wallet-payments/infrastructure/sender-key";
import type {
  AvailableWalletPayment, AvailableWalletPaymentWithSender, CompanyId, ConsumedWalletPayment, SenderName, WalletPaymentCode, WalletPaymentEvent, WalletPaymentId,
} from "@core/src/features/wallet-payments/domain/wallet-payment";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type KeyMissing = Readonly<{ code: "WALLET_PAYMENT_KEY_MISSING"; message: string }>;

const storedRowSchema = z.strictObject({
  id: z.uuid(), provider: walletProviderSchema, amount: z.string().regex(/^\d+(?:\.\d{1,2})?$/), currency: z.enum(currencies),
  code: z.string().regex(/^[A-Za-z0-9]{1,12}$/).nullable(), occurredAt: z.date(),
});
type StoredRow = z.infer<typeof storedRowSchema>;

/** `timestamp(3)` columns hold UTC: the instant is compared and written in UTC regardless of the session zone. */
const utc = (date: Date) => Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
const money = (row: Pick<StoredRow, "amount" | "currency">): Money => ({ amount: Number(row.amount), currency: row.currency });
const available = (row: StoredRow): AvailableWalletPayment => ({ id: row.id as WalletPaymentId, provider: row.provider, amount: money(row), occurredAt: row.occurredAt });
const unavailable = (message: string): PersistenceError => ({ code: "PERSISTENCE_UNAVAILABLE", message });

function parseRows(rows: readonly unknown[], stage: "parse"): readonly StoredRow[] {
  const valid: StoredRow[] = [];
  for (const row of rows) {
    const parsed = storedRowSchema.safeParse(row);
    if (parsed.success) valid.push(parsed.data);
    else log.error({ event: "wallet_payment_stored_invalid", walletPaymentId: (row as { id?: unknown }).id, companyId: getCompanyId(), stage }, "wallet_payment_stored_invalid");
  }
  return valid;
}

/** Stores the read payment with the sender sealed by `pgp_sym_encrypt`; the primary key closes the duplicate race. Runs in the company's transaction. */
export async function insertWalletPayment(event: WalletPaymentEvent): Promise<Result<"inserted" | "exists", PersistenceError | KeyMissing>> {
  const key = readSenderKey();
  if (key === null) return err({ code: "WALLET_PAYMENT_KEY_MISSING", message: "WALLET_PAYMENT_SENDER_KEY is not configured" });
  requireActiveTransaction(getCompanyId());
  try {
    const inserted = await prisma.$executeRaw`INSERT INTO "WalletPaymentEvent" ("id", "provider", "amount", "currency", "senderName", "code", "occurredAt", "receivedAt")
      VALUES (${event.id}::uuid, ${event.provider}, ${event.amount.amount.toFixed(2)}::numeric, ${event.amount.currency}, pgp_sym_encrypt(${event.senderName}, ${key}),
        ${event.code}, ${utc(event.occurredAt)}, ${utc(event.receivedAt)})
      ON CONFLICT ("id") DO NOTHING`;
    return ok(inserted === 1 ? "inserted" : "exists");
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_insert_wallet_payment", walletPaymentId: event.id, err: cause }, "unable_to_insert_wallet_payment");
    return err(unavailable("Unable to store the read payment"));
  }
}

/** Under RLS: `null` when the id is not a row of this company. */
export async function findWalletPaymentState(id: WalletPaymentId): Promise<Result<Readonly<{ consumed: boolean }> | null, PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<{ consumed: boolean }[]>`SELECT ("consumedAt" IS NOT NULL) AS "consumed" FROM "WalletPaymentEvent" WHERE "id" = ${id}::uuid`;
    return ok(rows[0] ? { consumed: rows[0].consumed } : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err(unavailable("Unable to read the read payment"));
  }
}

const availableColumns = Prisma.sql`"id", "provider", "amount"::text AS "amount", "currency", "code", "occurredAt"`;

type SenderResult = Readonly<{ ok: true; name: SenderName }> | Readonly<{ ok: false }>;

/** A wrong key or corrupt bytes raise a statement error: inside a transaction a savepoint contains it, so the row is skipped instead of aborting the read. */
async function decryptSender(id: string, key: string): Promise<Result<SenderResult, PersistenceError>> {
  const read = async (): Promise<Result<SenderResult, PersistenceError>> => {
    const rows = await prisma.$queryRaw<{ name: string | null }[]>`SELECT pgp_sym_decrypt("senderName", ${key}) AS "name" FROM "WalletPaymentEvent" WHERE "id" = ${id}::uuid`;
    const name = rows[0]?.name;
    return ok(typeof name === "string" && name.length > 0 && name.length <= 120 ? { ok: true, name: name as SenderName } : { ok: false });
  };
  try {
    if (inActiveTransaction()) {
      const contained = await withinSavepoint(read);
      if (contained.success) return contained;
      return contained.error.code === "CONTAINED_FAILURE" ? ok({ ok: false }) : err(unavailable("Unable to read the sender"));
    }
    return await read();
  } catch (cause) {
    const kind = classifyPersistenceFailure(cause);
    if (kind?.kind === "contained") return ok({ ok: false });
    if (kind === undefined) throw cause;
    return err(unavailable("Unable to read the sender"));
  }
}

/** The seller's candidate list: unused read payments of this exact amount with the decrypted sender and the code. A row that fails to parse or decrypt is logged and left out. */
export async function findAvailableWalletPaymentsWithSender(amount: Money, since: Date): Promise<Result<readonly AvailableWalletPaymentWithSender[], PersistenceError | KeyMissing>> {
  const key = readSenderKey();
  if (key === null) return err({ code: "WALLET_PAYMENT_KEY_MISSING", message: "WALLET_PAYMENT_SENDER_KEY is not configured" });
  const rows = await findAvailableRows(amount, since);
  if (!rows.success) return rows;
  const candidates: AvailableWalletPaymentWithSender[] = [];
  for (const row of rows.data) {
    const sender = await decryptSender(row.id, key);
    if (!sender.success) return sender;
    if (!sender.data.ok) {
      log.error({ event: "wallet_payment_stored_invalid", walletPaymentId: row.id, companyId: getCompanyId(), stage: "decrypt" }, "wallet_payment_stored_invalid");
      continue;
    }
    candidates.push({ ...available(row), senderName: sender.data.name, code: row.code as WalletPaymentCode | null });
  }
  return ok(candidates);
}

const sealedRowSchema = storedRowSchema.extend({ senderName: z.string().nullable() });

const logInvalid = (walletPaymentId: unknown, stage: "parse" | "decrypt") =>
  log.error({ event: "wallet_payment_stored_invalid", walletPaymentId, companyId: getCompanyId(), stage }, "wallet_payment_stored_invalid");

function withSender(rows: readonly unknown[]): readonly AvailableWalletPaymentWithSender[] {
  const found: AvailableWalletPaymentWithSender[] = [];
  for (const row of rows) {
    const parsed = sealedRowSchema.safeParse(row);
    if (!parsed.success) { logInvalid((row as { id?: unknown }).id, "parse"); continue; }
    const name = parsed.data.senderName;
    if (name === null || name.length === 0 || name.length > 120) { logInvalid(parsed.data.id, "decrypt"); continue; }
    found.push({ ...available(parsed.data), senderName: name as SenderName, code: parsed.data.code as WalletPaymentCode | null });
  }
  return found;
}

async function readPairableOneByOne(where: Prisma.Sql, key: string): Promise<Result<readonly AvailableWalletPaymentWithSender[], PersistenceError>> {
  let rows: readonly StoredRow[];
  try {
    rows = parseRows(await prisma.$queryRaw<unknown[]>`SELECT ${availableColumns} FROM "WalletPaymentEvent" WHERE ${where} ORDER BY "occurredAt" DESC, "id"`, "parse");
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err(unavailable("Unable to read the read payments"));
  }
  const found: AvailableWalletPaymentWithSender[] = [];
  for (const row of rows) {
    const sender = await decryptSender(row.id, key);
    if (!sender.success) return sender;
    if (!sender.data.ok) { logInvalid(row.id, "decrypt"); continue; }
    found.push({ ...available(row), senderName: sender.data.name, code: row.code as WalletPaymentCode | null });
  }
  return ok(found);
}

/**
 * Unused read payments of the company that match `where`, with the decrypted sender, for matching. One statement decrypts every row; a wrong key or corrupt bytes
 * fail the whole statement, so inside a transaction a savepoint contains it (outside one it runs alone) and the rows are then read without sender and decrypted one by one:
 * a row that does not decrypt is logged and left out, the rest are returned.
 */
async function readPairable(where: Prisma.Sql): Promise<Result<readonly AvailableWalletPaymentWithSender[], PersistenceError | KeyMissing>> {
  const key = readSenderKey();
  if (key === null) return err({ code: "WALLET_PAYMENT_KEY_MISSING", message: "WALLET_PAYMENT_SENDER_KEY is not configured" });
  const sealed = async (): Promise<Result<readonly unknown[], PersistenceError>> => ok(await prisma.$queryRaw<unknown[]>`SELECT ${availableColumns},
    pgp_sym_decrypt("senderName", ${key}) AS "senderName" FROM "WalletPaymentEvent" WHERE ${where} ORDER BY "occurredAt" DESC, "id"`);
  try {
    const read = inActiveTransaction() ? await withinSavepoint(sealed) : await sealed();
    if (read.success) return ok(withSender(read.data));
    if (read.error.code !== "CONTAINED_FAILURE") return err(unavailable("Unable to read the read payments"));
  } catch (cause) {
    const kind = classifyPersistenceFailure(cause);
    if (kind === undefined) throw cause;
    if (kind.kind !== "contained") return err(unavailable("Unable to read the read payments"));
  }
  return readPairableOneByOne(where, key);
}

/** The payments that can pair with a report: unused, in `currency`, read since `since` and after `after`, any amount, with the decrypted sender. Matching only; the sender is never logged. */
export function findPairablePayments(filter: Readonly<{ since: Date; after: Date; currency: Currency }>): Promise<Result<readonly AvailableWalletPaymentWithSender[], PersistenceError | KeyMissing>> {
  return readPairable(Prisma.sql`"currency" = ${filter.currency} AND "consumedAt" IS NULL AND "occurredAt" >= ${utc(filter.since)} AND "occurredAt" > ${utc(filter.after)}`);
}

/** One unused read payment inside the window, with its decrypted sender; `null` when it is used, expired or not the company's. */
export async function findPairablePayment(id: WalletPaymentId, since: Date): Promise<Result<AvailableWalletPaymentWithSender | null, PersistenceError | KeyMissing>> {
  const found = await readPairable(Prisma.sql`"id" = ${id}::uuid AND "consumedAt" IS NULL AND "occurredAt" >= ${utc(since)}`);
  return found.success ? ok(found.data[0] ?? null) : found;
}

async function findAvailableRows(amount: Money, since: Date): Promise<Result<readonly StoredRow[], PersistenceError>> {
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT ${availableColumns} FROM "WalletPaymentEvent"
      WHERE "amount" = ${amount.amount.toFixed(2)}::numeric AND "currency" = ${amount.currency} AND "consumedAt" IS NULL AND "occurredAt" >= ${utc(since)}
      ORDER BY "occurredAt" DESC, "id"`;
    return ok(parseRows(rows, "parse"));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err(unavailable("Unable to read the read payments"));
  }
}

/**
 * Uses the read payment once, inside the caller's transaction: locks the unused row of the window, erases amount, sender and code and keeps only the ids and times.
 * Answers the values the lock read (an `UPDATE ... RETURNING` would answer the erased `NULL`s). `null` when it is used, expired or not the company's.
 */
export async function consumeWalletPayment(id: WalletPaymentId, since: Date, consumedAt: Date): Promise<Result<ConsumedWalletPayment | null, PersistenceError>> {
  requireActiveTransaction(getCompanyId());
  try {
    const rows = await prisma.$queryRaw<unknown[]>`SELECT ${availableColumns} FROM "WalletPaymentEvent"
      WHERE "id" = ${id}::uuid AND "consumedAt" IS NULL AND "occurredAt" >= ${utc(since)} FOR UPDATE`;
    const row = parseRows(rows, "parse")[0];
    if (!row) return ok(null);
    await prisma.$executeRaw`UPDATE "WalletPaymentEvent" SET "consumedAt" = ${utc(consumedAt)}, "amount" = NULL, "senderName" = NULL, "code" = NULL WHERE "id" = ${id}::uuid`;
    return ok({ provider: row.provider, amount: money(row), code: row.code as WalletPaymentCode | null, occurredAt: row.occurredAt });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_consume_wallet_payment", walletPaymentId: id, err: cause }, "unable_to_consume_wallet_payment");
    return err(unavailable("Unable to use the read payment"));
  }
}

/** The company's country, `null` when it is missing or not a known one. */
export async function findCompanyCountry(companyId: CompanyId): Promise<Result<Country | null, PersistenceError>> {
  try {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { country: true } });
    return ok(company && isCountry(company.country) ? company.country : null);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err(unavailable("Unable to read the company"));
  }
}

/** Definer function: returns only company ids, so each delete still runs under RLS. */
export async function listCompaniesWithExpiredWalletPayments(cutoff: Date): Promise<Result<readonly CompanyId[], PersistenceError>> {
  try {
    const rows = await systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT public.companies_with_expired_wallet_payments(${cutoff.toISOString()}::timestamptz) AS "companyId"`;
    return ok(rows.map((row) => row.companyId as CompanyId));
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    return err(unavailable("Unable to list companies with expired read payments"));
  }
}

/** One batch of the company's rows whose `occurredAt` is before the cutoff, used or not; answers how many it deleted. */
export async function deleteExpiredWalletPaymentBatch(companyId: CompanyId, cutoff: Date, limit: number): Promise<Result<number, PersistenceError>> {
  requireActiveTransaction(companyId);
  try {
    const deleted = await prisma.$executeRaw`DELETE FROM "WalletPaymentEvent" WHERE "companyId" = ${companyId}::uuid AND "id" IN (
        SELECT "id" FROM "WalletPaymentEvent" WHERE "companyId" = ${companyId}::uuid AND "occurredAt" < ${utc(cutoff)} ORDER BY "occurredAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)`;
    return ok(deleted);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_delete_wallet_payments", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_delete_wallet_payments");
    return err(unavailable("Unable to delete read payments"));
  }
}
