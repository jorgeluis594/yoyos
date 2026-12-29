import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { deleteMarkedCompanies, type DeleteMarkedCompaniesDeps } from "@core/src/features/account-deletion/application/delete-marked-companies";

const marked = (companyId: string) => ({ companyId, requestedAt: new Date("2026-12-01T00:00:00Z") });

function deps(overrides: Partial<DeleteMarkedCompaniesDeps> = {}) {
  return {
    listMarkedCompanies: async () => ok([marked("first"), marked("second")]),
    tables: ["Order", "Image"], imageTable: "Image",
    hasMessages: async () => ok(false),
    readFiles: async () => ok([]),
    deleteFile: async () => ok(undefined),
    deleteImages: async () => ok(0),
    deleteRows: vi.fn(async () => ok(0)),
    deleteJobs: async () => ok(undefined),
    deleteCompany: vi.fn(async () => ok(undefined)),
    fileCursors: new Map<string, string>(),
    log: { info: vi.fn(), error: vi.fn() },
    clock: () => new Date("2026-12-02T00:00:00Z"),
    ...overrides,
  } satisfies DeleteMarkedCompaniesDeps;
}

const signal = new AbortController().signal;

test("one failing company does not stop the deletion of the next one", async () => {
  const run = deps({ deleteRows: vi.fn(async (companyId) => companyId === "first" ? err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) : ok(0)) });

  expect(await deleteMarkedCompanies(signal, run)).toEqual(ok({ companies: 2, finished: 1, failed: 1 }));
  expect(run.deleteCompany).toHaveBeenCalledExactlyOnceWith("second");
  expect(run.log.error).toHaveBeenCalledWith({ event: "company_deletion_failed", companyId: "first", stage: "records", table: "Order", errorCode: "PERSISTENCE_UNAVAILABLE" }, "company_deletion_failed");
});

test("a thrown error is logged with its cause and the next company finishes", async () => {
  const cause = new Error("boom");
  const run = deps({ deleteRows: vi.fn(async (companyId) => { if (companyId === "first") throw cause; return ok(0); }) });

  expect(await deleteMarkedCompanies(signal, run)).toEqual(ok({ companies: 2, finished: 1, failed: 1 }));
  expect(run.log.error).toHaveBeenCalledWith({ event: "company_deletion_failed", companyId: "first", stage: "records", table: "Order", errorCode: "UNEXPECTED", err: cause }, "company_deletion_failed");
});

test("repeats a table until a batch comes back short", async () => {
  const batches = [500, 500, 3];
  const run = deps({ listMarkedCompanies: async () => ok([marked("first")]), deleteRows: vi.fn(async () => ok(batches.shift() ?? 0)) });

  await deleteMarkedCompanies(signal, run);

  expect(run.deleteRows).toHaveBeenCalledTimes(3);
  expect(run.log.info).toHaveBeenCalledWith(expect.objectContaining({ rows: 1003, finished: true }), "company_deletion_progress");
});

test("starts no work after 240 seconds and leaves the company for the next run", async () => {
  let elapsed = 0;
  const run = deps({ clock: () => new Date(Date.UTC(2026, 11, 2) + elapsed), deleteRows: vi.fn(async () => { elapsed = 240_000; return ok(500); }) });

  expect(await deleteMarkedCompanies(signal, run)).toEqual(ok({ companies: 2, finished: 0, failed: 0 }));
  expect(run.deleteRows).toHaveBeenCalledOnce();
  expect(run.deleteCompany).not.toHaveBeenCalled();
});

test("stops between groups of files when the time is up and keeps their rows", async () => {
  let elapsed = 0;
  const images = Array.from({ length: 30 }, (_, index) => ({ id: String(index), storageKey: String(index) }));
  const deleteFile = vi.fn(async () => { elapsed = 240_000; return ok(undefined); });
  const run = deps({ listMarkedCompanies: async () => ok([marked("first")]), tables: ["Image"], readFiles: async () => ok(images), deleteFile,
    deleteImages: vi.fn(async () => ok(30)), clock: () => new Date(Date.UTC(2026, 11, 2) + elapsed) });

  expect(await deleteMarkedCompanies(signal, run)).toEqual(ok({ companies: 1, finished: 0, failed: 0 }));
  expect(deleteFile).toHaveBeenCalledTimes(10);
  expect(run.deleteImages).not.toHaveBeenCalled();
});

test("goes on from the last deleted file when the files of a company take more than one run", async () => {
  let elapsed = 0;
  const page = (start: number) => Array.from({ length: 100 }, (_, index) => ({ id: String(start + index), storageKey: String(start + index) }));
  const readFiles = vi.fn(async (_company: string, after: string | null) => ok(after === null ? page(0) : []));
  // Time runs out with the last file of the first page.
  const deleteFile = async (key: string) => { if (key === "99") elapsed += 240_000; return ok(undefined); };
  const run = deps({ listMarkedCompanies: async () => ok([marked("first")]), hasMessages: async () => ok(true), readFiles, deleteFile, clock: () => new Date(Date.UTC(2026, 11, 2) + elapsed) });

  await deleteMarkedCompanies(signal, run);
  await deleteMarkedCompanies(signal, run);

  expect(readFiles.mock.calls[1]).toEqual(["first", "99", 100]);
});
