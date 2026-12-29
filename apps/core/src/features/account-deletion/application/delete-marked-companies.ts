import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type MarkedCompany = Readonly<{ companyId: string; requestedAt: Date }>;
export type CompanyFile = Readonly<{ id: string; storageKey: string }>;
export type PurgeError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "EVENT_BUS_UNAVAILABLE"; message: string }>;

type Log = (fields: Record<string, unknown>, message: string) => void;
type Stage = "files" | "records" | "jobs" | "company";

export type DeleteMarkedCompaniesDeps<Table extends string = string> = Readonly<{
  listMarkedCompanies: () => Promise<Result<readonly MarkedCompany[], PurgeError>>;
  /** Children first. `imageTable` is the one whose rows point at files. */
  tables: readonly Table[];
  imageTable: Table;
  hasMessages: (companyId: string) => Promise<Result<boolean, PurgeError>>;
  /** Images by id, after `afterId` (from the first one when null). */
  readFiles: (companyId: string, afterId: string | null, limit: number) => Promise<Result<readonly CompanyFile[], PurgeError>>;
  /** A file that does not exist counts as deleted. */
  deleteFile: (storageKey: string) => Promise<Result<unknown, Readonly<{ code?: string; message: string }>>>;
  deleteImages: (companyId: string, ids: readonly string[]) => Promise<Result<number, PurgeError>>;
  /** Deletes up to `limit` rows in one transaction and answers how many. */
  deleteRows: (companyId: string, table: Table, limit: number) => Promise<Result<number, PurgeError>>;
  deleteJobs: (companyId: string) => Promise<Result<unknown, PurgeError>>;
  /** The company's people and then the company, in one transaction. */
  deleteCompany: (companyId: string) => Promise<Result<unknown, PurgeError>>;
  /** Last image whose file a previous run deleted, per company. It only saves work: losing it starts over. */
  fileCursors: Map<string, string>;
  log: Readonly<{ info: Log; error: Log }>;
  clock: () => Date;
}>;

export type DeleteMarkedCompaniesOutput = Readonly<{ companies: number; finished: number; failed: number }>;

const filePageSize = 100;
const filesAtOnce = 10;
const rowBatchSize = 500;
/** No work starts after this; the job expires at 290 s. */
const startCutoffMs = 240_000;

type Progress = { rows: number; files: number; stage: Stage; table: string | undefined };
/** `false`: the run ran out of time, or was aborted, before finishing. */
type Step = Promise<Result<boolean, PurgeError>>;

const storageFailed = (): PurgeError => ({ code: "IMAGE_STORAGE_UNAVAILABLE", message: "Unable to delete a file" });

async function deleteFiles(files: readonly CompanyFile[], deps: Pick<DeleteMarkedCompaniesDeps, "deleteFile">, progress: Progress, outOfTime: () => boolean): Step {
  for (let start = 0; start < files.length; start += filesAtOnce) {
    if (outOfTime()) return ok(false);
    const results = await Promise.all(files.slice(start, start + filesAtOnce).map((file) => deps.deleteFile(file.storageKey)));
    progress.files += results.filter((result) => result.success).length;
    if (results.some((result) => !result.success)) return err(storageFailed());
  }
  return ok(true);
}

/** So that photos stop being public first. Without messages a previous run got past this step, and the rows' step deletes what is left. */
async function deletePublicFiles<Table extends string>(companyId: string, deps: DeleteMarkedCompaniesDeps<Table>, progress: Progress, outOfTime: () => boolean): Step {
  const messages = await deps.hasMessages(companyId);
  if (!messages.success) return messages;
  if (!messages.data) return ok(true);
  for (;;) {
    if (outOfTime()) return ok(false);
    const files = await deps.readFiles(companyId, deps.fileCursors.get(companyId) ?? null, filePageSize);
    if (!files.success) return files;
    const deleted = await deleteFiles(files.data, deps, progress, outOfTime);
    if (!deleted.success || !deleted.data) return deleted;
    if (files.data.length < filePageSize) return ok(true);
    deps.fileCursors.set(companyId, files.data[files.data.length - 1].id);
  }
}

/** The files of a batch go before its rows: the row is the only record of the file. Null: out of time, with the rows kept. */
async function deleteImageBatch<Table extends string>(companyId: string, deps: DeleteMarkedCompaniesDeps<Table>, progress: Progress, outOfTime: () => boolean): Promise<Result<number | null, PurgeError>> {
  const images = await deps.readFiles(companyId, null, rowBatchSize);
  if (!images.success) return images;
  const files = await deleteFiles(images.data, deps, progress, outOfTime);
  if (!files.success) return files;
  if (!files.data) return ok(null);
  return images.data.length === 0 ? ok(0) : deps.deleteImages(companyId, images.data.map((image) => image.id));
}

async function deleteTables<Table extends string>(companyId: string, deps: DeleteMarkedCompaniesDeps<Table>, progress: Progress, outOfTime: () => boolean): Step {
  for (const table of deps.tables) {
    progress.table = table;
    for (;;) {
      if (outOfTime()) return ok(false);
      const deleted = table === deps.imageTable ? await deleteImageBatch(companyId, deps, progress, outOfTime) : await deps.deleteRows(companyId, table, rowBatchSize);
      if (!deleted.success) return deleted;
      if (deleted.data === null) return ok(false);
      progress.rows += deleted.data;
      if (deleted.data < rowBatchSize) break;
    }
  }
  progress.table = undefined;
  return ok(true);
}

async function purgeCompany<Table extends string>(companyId: string, deps: DeleteMarkedCompaniesDeps<Table>, progress: Progress, outOfTime: () => boolean): Step {
  progress.stage = "files";
  const files = await deletePublicFiles(companyId, deps, progress, outOfTime);
  if (!files.success || !files.data) return files;
  progress.stage = "records";
  const rows = await deleteTables(companyId, deps, progress, outOfTime);
  if (!rows.success || !rows.data) return rows;
  if (outOfTime()) return ok(false);
  progress.stage = "jobs";
  const jobs = await deps.deleteJobs(companyId);
  if (!jobs.success) return jobs;
  progress.stage = "company";
  const company = await deps.deleteCompany(companyId);
  if (!company.success) return company;
  deps.fileCursors.delete(companyId);
  return ok(true);
}

/**
 * Deletes everything of the businesses marked for deletion, oldest first. Every step can repeat, so a run that stops
 * anywhere is finished by a later one. A failure stops only its company.
 */
export async function deleteMarkedCompanies<Table extends string>(signal: AbortSignal, deps: DeleteMarkedCompaniesDeps<Table>): Promise<Result<DeleteMarkedCompaniesOutput, PurgeError>> {
  const started = deps.clock().getTime();
  const outOfTime = () => signal.aborted || deps.clock().getTime() - started >= startCutoffMs;
  const listed = await deps.listMarkedCompanies();
  if (!listed.success) return listed;
  let finished = 0;
  let failed = 0;
  for (const { companyId } of listed.data) {
    if (outOfTime()) break;
    const begun = deps.clock().getTime();
    const progress: Progress = { rows: 0, files: 0, stage: "files", table: undefined };
    let result: Result<boolean, PurgeError>;
    let thrown: Readonly<{ cause: unknown }> | undefined;
    try {
      result = await purgeCompany(companyId, deps, progress, outOfTime);
    } catch (cause) {
      thrown = { cause };
      result = err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unexpected failure" });
    }
    if (result.success) finished += result.data ? 1 : 0;
    else {
      failed += 1;
      deps.log.error({ event: "company_deletion_failed", companyId, stage: progress.stage, table: progress.table, errorCode: thrown ? "UNEXPECTED" : result.error.code,
        ...(thrown ? { err: thrown.cause } : {}) }, "company_deletion_failed");
    }
    deps.log.info({ event: "company_deletion_progress", companyId, rows: progress.rows, files: progress.files,
      finished: result.success && result.data, durationMs: deps.clock().getTime() - begun }, "company_deletion_progress");
  }
  return ok({ companies: listed.data.length, finished, failed });
}
