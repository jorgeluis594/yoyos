import { beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@core/src/features/orders/domain/order";
import type { DocumentNumber, SaleDocumentId, Series } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxDocumentProblemEntry, TaxDocumentProblemList } from "@core/src/features/invoicing/application/list-tax-document-problems";
import { runTaxDocumentCheck, runTaxDocumentsReport, type TaxDocumentCheckCommand, type TaxDocumentsReportCommand } from "@core/src/features/invoicing/presentation/tax-documents-command";
import { log } from "@core/src/shared/infrastructure/logger";
import { hashToken, parseTraceReaders } from "@core/src/shared/infrastructure/reader-token";

const readers = parseTraceReaders(`Ana:${hashToken("ana-token")}`);
const company = "11111111-1111-4111-8111-111111111111" as CompanyId;
const entry: TaxDocumentProblemEntry = { companyId: company, companyName: "Boutique Carla", orderNumber: 1042, saleDocumentId: "d" as SaleDocumentId, kind: "consumer", series: "B001" as Series,
  number: 124 as DocumentNumber, cause: { kind: "rejected", reason: "provider_rejected" }, startedAt: new Date("2026-12-26T23:04:00Z"),
  providerText: "RUC no válido\u001b[31m\nsegunda línea", lastCheckedAt: null, nextCheckAt: null };

function output() {
  const out: string[] = [];
  const errors: string[] = [];
  return { out, errors, command: { readers, osUser: "jorge", token: async () => "ana-token", print: (text: string) => out.push(text), fail: (text: string) => errors.push(text) } };
}
async function report(args: readonly string[], listed: Awaited<ReturnType<TaxDocumentsReportCommand["report"]>>) {
  const world = output();
  const read = vi.fn(async () => listed);
  return { ...world, read, exit: await runTaxDocumentsReport({ ...world.command, args, report: read }) };
}
const list = (entries: readonly TaxDocumentProblemEntry[], unreadable = 0) => ok<TaxDocumentProblemList>({ entries, unreadable });
beforeEach(() => { vi.restoreAllMocks(); });

test("without problems the list says there are none, and with filters it says none match", async () => {
  expect((await report([], list([]))).out).toEqual(["No hay boletas ni facturas con problemas.\n"]);
  for (const args of [["--problem", "rejected"], ["--company", company], ["--since", "2026-12-01"]]) {
    expect((await report(args, list([]))).out).toEqual(["Ninguna con estos filtros.\n"]);
  }
});

test("an unreadable row is counted, does not hide the rest and is never reported as no problems", async () => {
  expect((await report([], list([], 2))).out).toEqual(["2 documentos no se pudieron leer; revisa los registros.\n"]);
  const text = (await report([], list([entry], 1))).out.join("");
  expect(text).toContain("Documento: Boleta B001-124");
  expect(text).toContain("1 documento no se pudo leer; revisa los registros.");
});

test("an entry shows the alert's fields, the provider's text on one line, the checks and the command", async () => {
  const world = await report(["--problem", "checks-stopped", "--since", "2026-12-01"], list([entry]));
  expect(world.exit).toBe(0);
  expect(world.read).toHaveBeenCalledWith({ companyId: null, problem: "checks_stopped", rejectedSince: new Date("2026-12-01T05:00:00Z") });
  expect(world.out.join("")).toBe(["Empresa: Boutique Carla", "Pedido: #1042", "Documento: Boleta B001-124", "Problema: Rechazada", "Motivo: La rechazó Factpro",
    "Desde: 26/12/2026 18:04", "Qué hacer: Mira el detalle con el comando, escribe a la empresa y emite el reemplazo en Factpro.", "Detalle: RUC no válido [31m segunda línea",
    "Última comprobación: —", "Próxima comprobación: —", `Comprobar: pnpm tax-documents:check --company ${company} --document B001-124`].join("\n") + "\n");
});

test("a list that cannot be read says so and fails", async () => {
  const world = await report([], err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  expect(world.exit).toBe(1);
  expect(world.out).toEqual([]);
  expect(world.errors).toEqual(["No se pudo leer la lista. Inténtalo de nuevo."]);
});

test("without a valid token nothing is read or printed", async () => {
  const warn = vi.spyOn(log, "warn");
  for (const token of [null, "nope"]) {
    const world = output();
    const read = vi.fn(async () => list([entry]));
    const check = vi.fn<TaxDocumentCheckCommand["check"]>();
    expect(await runTaxDocumentsReport({ ...world.command, token: async () => token, args: [], report: read })).toBe(1);
    expect(await runTaxDocumentCheck({ ...world.command, token: async () => token, args: ["--company", company, "--document", "B001-124"], check })).toBe(1);
    expect(read).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    expect(world.out).toEqual([]);
  }
  expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: "tax_documents_query_refused", command: "tax-documents:check", reason: "unknown_token" }), "tax_documents_query_refused");
});

test("wrong arguments print the usage and never ask for the token", async () => {
  const token = vi.fn(async () => "ana-token");
  const world = output();
  for (const args of [["--company", "c"], ["--problem", "other"], ["--since"], ["--since", "yesterday"], ["--verbose", "1"]]) {
    expect(await runTaxDocumentsReport({ ...world.command, token, args, report: async () => list([]) })).toBe(2);
  }
  for (const args of [[], ["--company", company], ["--company", company, "--document", "B001"], ["--company", company, "--document", "B001-0"]]) {
    expect(await runTaxDocumentCheck({ ...world.command, token, args, check: vi.fn() })).toBe(2);
  }
  expect(token).not.toHaveBeenCalled();
  expect(world.errors[0]).toContain("tax-documents:report");
  expect(world.errors.at(-1)).toContain("tax-documents:check");
});

test("the check prints what the document answered and logs who ran it", async () => {
  const info = vi.spyOn(log, "info");
  const named = { saleDocumentId: "d" as SaleDocumentId, kind: "consumer" as const, series: "B001" as Series, number: 124 as DocumentNumber };
  const run = async (checked: Awaited<ReturnType<TaxDocumentCheckCommand["check"]>>) => {
    const world = output();
    const check = vi.fn(async () => checked);
    const exit = await runTaxDocumentCheck({ ...world.command, args: ["--company", company, "--document", "b001-124"], check });
    expect(check).toHaveBeenCalledWith({ companyId: company, series: "B001", number: 124 });
    return [exit, ...world.out, ...world.errors];
  };
  expect(await run(ok({ ...named, outcome: "issued" }))).toEqual([0, "Boleta B001-124: emitida.\n"]);
  expect(await run(ok({ ...named, outcome: "rejected", reason: "tax_authority_rejected" }))).toEqual([0, "Boleta B001-124: rechazada. La rechazó SUNAT.\n"]);
  expect(await run(ok({ ...named, outcome: "requeued" }))).toEqual([0, "Factpro no tiene la boleta B001-124. Yoyos la enviará de nuevo con el mismo número.\n"]);
  expect(await run(ok({ ...named, outcome: "unchanged" }))).toEqual([0, "Sigue igual: Factpro no dio una respuesta definitiva.\n"]);
  const refusal = (code: "SEND_STOPPED" | "CHECK_IN_PROGRESS" | "PERSISTENCE_UNAVAILABLE") => err({ code, message: code, saleDocumentId: null });
  expect(await run(refusal("SEND_STOPPED"))).toEqual([0, "Yoyos ya no envía este documento. Resuélvelo en Factpro.\n"]);
  expect(await run(refusal("CHECK_IN_PROGRESS"))).toEqual([0, "Se está comprobando ahora. Inténtalo en unos minutos.\n"]);
  expect(await run(refusal("PERSISTENCE_UNAVAILABLE"))).toEqual([1, "No se pudo comprobar. Inténtalo de nuevo."]);
  expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "tax_document_checked", reader: "Ana", osUser: "jorge", companyId: company, saleDocumentId: "d", outcome: "issued" }), "tax_document_checked");
});
