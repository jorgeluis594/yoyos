import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DocumentNumber, DocumentSeries, Series } from "@core/src/features/invoicing/domain/sale-document";
import { fakeRules, access } from "@core/src/features/invoicing/application/sale-document-test-support";
import { getSalesNoteSeries } from "@core/src/features/invoicing/application/get-sales-note-series";
import { saveSalesNoteSeries, type SaveSalesNoteSeriesDeps, type SaveSalesNoteSeriesError } from "@core/src/features/invoicing/application/save-sales-note-series";

/** An in-memory series row and the last number issued with each series. */
function setup(initial: { stored?: DocumentSeries; last?: Record<string, number> } = {}) {
  const store = { row: initial.stored ?? null as DocumentSeries | null, events: [] as string[], logs: [] as unknown[] };
  const deps: SaveSalesNoteSeriesDeps = {
    countryOf: (country) => country === "PE" ? { ...fakeRules } : null,
    transaction: async <T>(_: string, work: () => Promise<Result<T, SaveSalesNoteSeriesError>>) => { store.events.push("begin"); const done = await work(); store.events.push("end"); return done; },
    lockDocumentSeries: async (kind, options) => {
      store.events.push("lock");
      store.row ??= { kind, series: options?.createWith ?? ("NV01" as Series), nextNumber: 1 as DocumentNumber };
      return ok(store.row);
    },
    findLastNumber: async (_kind, series) => ok((initial.last?.[series] ?? null) as DocumentNumber | null),
    updateDocumentSeries: async (change) => { store.events.push("update"); store.row = { kind: change.kind, series: change.series, nextNumber: change.nextNumber }; return ok(null); },
    log: { info: (fields) => store.logs.push(fields), warn: vi.fn(), error: vi.fn() },
  };
  return { store, deps };
}

describe("saveSalesNoteSeries", () => {
  test("saves NV02 with next number 50 and logs sales_note_series_saved", async () => {
    const { store, deps } = setup();
    expect(await saveSalesNoteSeries(access, { series: " nv02 ", nextNumber: "50" }, deps)).toEqual({ success: true, data: { series: "NV02", nextNumber: 50 } });
    expect(store.row).toEqual({ kind: "sales_note", series: "NV02", nextNumber: 50 });
    expect(store.logs).toEqual([expect.objectContaining({ event: "sales_note_series_saved", companyId: "company-1", series: "NV02", nextNumber: 50 })]);
  });

  test("refuses B002 and F001, and a missing or malformed number, before opening any transaction", async () => {
    const { store, deps } = setup();
    const issues = async (series: string, nextNumber: string) => {
      const answer = await saveSalesNoteSeries(access, { series, nextNumber }, deps);
      return answer.success ? null : "issues" in answer.error ? answer.error.issues : answer.error.code;
    };
    expect(await issues("B002", "1")).toEqual([{ field: "series", rule: "format" }]);
    expect(await issues("F001", "1")).toEqual([{ field: "series", rule: "format" }]);
    expect(await issues("", "")).toEqual([{ field: "series", rule: "required" }, { field: "nextNumber", rule: "required" }]);
    expect(await issues("NV01", "0")).toEqual([{ field: "nextNumber", rule: "format" }]);
    expect(await issues("NV01", "1.5")).toEqual([{ field: "nextNumber", rule: "format" }]);
    expect(await issues("NV01", "100000000")).toEqual([{ field: "nextNumber", rule: "format" }]);
    expect(store.events).toEqual([]);
  });

  test("refuses a next number at or below the last sales note issued with that series", async () => {
    const { store, deps } = setup({ last: { NV02: 50 } });
    for (const next of ["10", "50"]) {
      expect(await saveSalesNoteSeries(access, { series: "NV02", nextNumber: next }, deps)).toMatchObject({ success: false, error: { code: "INVALID_SALES_NOTE_SERIES", issues: [{ field: "nextNumber", rule: "not_above_last", lastUsed: 50 }] } });
    }
    expect(store.events).not.toContain("update");
    expect(await saveSalesNoteSeries(access, { series: "NV02", nextNumber: "51" }, deps)).toMatchObject({ success: true });
    expect(await saveSalesNoteSeries(access, { series: "NV02", nextNumber: "51" }, deps)).toMatchObject({ success: true });
  });

  test("answers invoicing unavailable for a country without rules", async () => {
    const { deps } = setup();
    expect(await saveSalesNoteSeries({ ...access, country: "CO" }, { series: "NV01", nextNumber: "1" }, deps)).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
  });
});

describe("getSalesNoteSeries", () => {
  const countryOf = (country: string) => country === "PE" ? fakeRules : null;
  test("reads the default series NV01 with next number 1 when the company never saved one", async () => {
    expect(await getSalesNoteSeries(access, { countryOf, findDocumentSeries: async () => ok(null) })).toEqual({ success: true, data: { series: "NV01", nextNumber: 1 } });
  });
  test("reads the stored series", async () => {
    const stored: DocumentSeries = { kind: "sales_note", series: "NV02" as Series, nextNumber: 50 as DocumentNumber };
    expect(await getSalesNoteSeries(access, { countryOf, findDocumentSeries: async () => ok(stored) })).toEqual({ success: true, data: { series: "NV02", nextNumber: 50 } });
  });
});
