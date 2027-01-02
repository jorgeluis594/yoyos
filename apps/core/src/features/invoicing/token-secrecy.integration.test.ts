import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { asSeller, cleanupCompanies, contextOf, newCompany, newOrder, sentinel, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { settleAsIssued } from "@core/src/features/invoicing/infrastructure/tax-submission-settle.integration";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

/**
 * CI guard of product criterion 27: no API response and no log line of the invoicing routes contains the provider token.
 * The logger is spied before the routes load, so every call of the process logger is captured with its raw arguments (stricter than the redaction of the real destination).
 */
const fake = await startFakeFactpro();
process.env.FACTPRO_API_URL = fake.url;
/** The platform's Factpro account token: like each company's token, it must reach no response and no log line. */
const accountSentinel = "factpro-account-sentinel-8e2f10";
process.env.FACTPRO_ACCOUNT_TOKEN = accountSentinel;
process.env.INVOICING_SEND_TIMEOUT_MS = "700";
const logged: unknown[][] = [];
const levels = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
const spyOnLogger = () => { for (const level of levels) vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { logged.push(args); }) as never); };
spyOnLogger();
const { action: saleDocumentAction, loader: saleDocumentLoader } = await import("@core/app/routes/order-sale-documents");
const { action: checkAction } = await import("@core/app/routes/order-sale-documents-check");
const { loader: fileLoader } = await import("@core/app/routes/order-sale-documents-file");
const { action: settingsAction, loader: settingsLoader } = await import("@core/app/routes/invoicing-settings");
const { orders, publishApplicationEvent } = await import("@core/src/features/orders/composition");
const { createSendTaxSubmissionHandler } = await import("@core/src/features/invoicing/tax-submission-composition");
const sendTaxSubmissionHandler = createSendTaxSubmissionHandler(orders, publishApplicationEvent);

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Route tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });

/** Everything an observer outside the server sees or reads: response bodies and headers, and the logger's arguments. */
const responses: string[] = [];
const seen = (text: string) => { responses.push(text); };
async function capture(run: () => Promise<unknown>): Promise<Response | null> {
  let outcome: unknown;
  try { outcome = await run(); } catch (thrown) { outcome = thrown; }
  if (outcome instanceof Response) {
    const copy = outcome.clone();
    seen(`${[...copy.headers].map(([key, value]) => `${key}: ${value}`).join("\n")}\n${await copy.text()}`);
    return outcome;
  }
  seen(inspect(outcome, { depth: 12, maxStringLength: null }));
  return null;
}

const json = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = (company: Company, orderId: string, body: unknown) => capture(() => asSeller(company, () => saleDocumentAction({ context: contextOf(company), params: { orderId }, request: json(`/orders/${orderId}/sale-documents`, body) } as unknown as ActionFunctionArgs)));
const card = (company: Company, orderId: string) => capture(() => asSeller(company, () => saleDocumentLoader({ context: contextOf(company), params: { orderId }, request: new Request(`http://localhost/orders/${orderId}/sale-documents`) } as unknown as LoaderFunctionArgs)));
const check = (company: Company, orderId: string, body: unknown) => capture(() => asSeller(company, () => checkAction({ context: contextOf(company), params: { orderId }, request: json(`/orders/${orderId}/sale-documents/check`, body) } as unknown as ActionFunctionArgs)));
const download = (company: Company, orderId: string, saleDocumentId: string, file: string) => capture(() => asSeller(company, () => fileLoader({ context: contextOf(company), params: { orderId, documentId: saleDocumentId, file }, request: new Request("http://localhost/x") } as unknown as LoaderFunctionArgs)));
const saveProfile = (company: Company, body: unknown) => capture(() => asSeller(company, () => settingsAction({ context: contextOf(company), request: json("/settings/invoicing", body) } as unknown as ActionFunctionArgs)));
const readProfile = (company: Company) => capture(() => asSeller(company, () => settingsLoader({ context: contextOf(company) } as unknown as LoaderFunctionArgs)));
const profileBody = (taxId = "20601234567") => ({ intent: "profile", issuer: { taxId, legalName: "Kira Store SAC", tradeName: "", address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } } });

async function issue(company: Company, orderId: string, overrides: Record<string, unknown> = {}) {
  const kind = (overrides.kind as string | undefined) ?? "consumer";
  const preview = await post(company, orderId, { intent: "preview", kind });
  const { digest } = (await preview?.clone().json().catch(() => ({ digest: "x" })) ?? { digest: "x" }) as { digest: string };
  const saleDocumentId = randomUUID();
  await post(company, orderId, { intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest, ...overrides });
  return saleDocumentId;
}

/** The token as an observer could find it: clear, base64, hex, and the sealed bytes the database stores (clear, base64 and hex of them). */
async function secretsOf(company: Company): Promise<string[]> {
  const sealed = (await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company.id])).rows[0].providerToken as Buffer;
  return [sentinel, Buffer.from(sentinel).toString("base64"), Buffer.from(sentinel).toString("hex"), sealed.toString("base64"), sealed.toString("hex")];
}
/** The account token and the company token the provider handed out at onboarding, clear, base64 and hex, plus the sealed bytes stored for that company. */
async function onboardingSecretsOf(company: Company, companyToken: string): Promise<string[]> {
  const sealed = (await admin.query(`SELECT "providerToken" FROM "FiscalProfile" WHERE "companyId" = $1`, [company.id])).rows[0].providerToken as Buffer;
  return [accountSentinel, companyToken, ...[accountSentinel, companyToken].flatMap((value) => [Buffer.from(value).toString("base64"), Buffer.from(value).toString("hex")]), sealed.toString("base64"), sealed.toString("hex")];
}
/** Puts a stored document in the state a send that may have reached the provider leaves it: «sin confirmar», due now, and registered at the provider when `registered`. */
async function makeUnconfirmed(saleDocumentId: string, registered = false) {
  await admin.query(`UPDATE "TaxSubmission" s SET status = 'unconfirmed', "unconfirmedAt" = now(), "lastSentAt" = d."requestedAt", "nextCheckAt" = now() - interval '1 second' FROM "SaleDocument" d WHERE d.id = s."saleDocumentId" AND s."saleDocumentId" = $1`, [saleDocumentId]);
  if (!registered) return;
  const { series, number, totalAmount } = (await admin.query(`SELECT series, number, "totalAmount" FROM "SaleDocument" WHERE id = $1`, [saleDocumentId])).rows[0] as { series: string; number: string; totalAmount: string };
  fake.documents.set(`${series}-${number}`, { serie: series, numero: String(number), items: [{ cantidad: 1, precio_unitario: Number(totalAmount) }], totales: { total_venta: Number(totalAmount) } });
}
const reject = (saleDocumentId: string) => admin.query(`UPDATE "TaxSubmission" SET status = 'rejected', "rejectedAt" = now(), "rejectionReason" = 'provider_rejected', "nextCheckAt" = NULL WHERE "saleDocumentId" = $1`, [saleDocumentId]);
const everything = () => [...responses, ...logged.map((args) => inspect(args, { depth: 12, maxStringLength: null }))].join("\n");

/** Raw object keys the gateway must never hand to the logger. */
const forbiddenKeys = ["request", "response", "body", "document", "payload", "headers"];
const keysOf = (value: unknown, found = new Set<string>(), depth = 0): Set<string> => {
  if (value && typeof value === "object" && depth < 12) for (const [key, nested] of Object.entries(value)) { found.add(key); keysOf(nested, found, depth + 1); }
  return found;
};

beforeAll(async () => { await admin.connect(); });
beforeEach(() => { fake.reset(); fake.script.token = sentinel; responses.length = 0; logged.length = 0; });
afterEach(() => { responses.length = 0; logged.length = 0; });
afterAll(async () => { vi.restoreAllMocks(); await cleanupCompanies(); await admin.end(); await fake.close(); });

test("no response or log line of the invoicing routes contains the provider token", async () => {
  // The detector sees a leak: a logged sentinel and a returned base64 sentinel are both found.
  log.info({ leaked: sentinel }); seen(Buffer.from(sentinel).toString("base64"));
  expect(everything()).toContain(sentinel);
  expect(everything()).toContain(Buffer.from(sentinel).toString("base64"));
  responses.length = 0; logged.length = 0;

  const company = await newCompany();
  const factura = { taxId: "20100070970", legalName: "Cliente SAC", address: "" };

  // Settings: read, save again, a request that carries a token, an invalid save.
  await readProfile(company);
  await saveProfile(company, profileBody());
  await saveProfile(company, { ...profileBody(), token: { kind: "replace", value: sentinel } });
  await saveProfile(company, { ...profileBody(), issuer: { ...profileBody().issuer, taxId: "123" } });
  await saveProfile(company, "not a profile");
  await readProfile(company);
  const withoutProfile = await newCompany("PE", false);
  const outsidePeru = await newCompany("CO", false);
  await readProfile(outsidePeru);

  // Onboarding: the first save creates the business with the account token; a failure in the middle and its retry; a refused account token; a RUC the provider already has.
  fake.script.accountToken = accountSentinel;
  const onboarded = await newCompany("PE", false);
  fake.script.onboarding = ({ method, path }) => method === "POST" && path.startsWith("/series/") ? { kind: "failure", mensaje: `rechazo con ${accountSentinel}` } : null;
  await saveProfile(onboarded, profileBody("20100070970"));
  fake.script.onboarding = () => null;
  await saveProfile(onboarded, profileBody("20100070970"));
  await readProfile(onboarded);
  const duplicate = await newCompany("PE", false);
  await saveProfile(duplicate, profileBody("20100070970"));
  fake.script.accountToken = "not-the-account-token";
  await saveProfile(duplicate, profileBody("20100070971"));
  fake.script.accountToken = accountSentinel;
  const onboardedToken = fake.companies.get("20100070970")!.token;

  // Issue: success, the provider rejection, refused token with the /empresas probe, unknown, invalid buyer, changed order.
  const paid = await newOrder(company);
  await card(company, paid);
  const issued = await issue(company, paid);
  await settleAsIssued(admin, fake, issued);
  await card(company, paid);
  await issue(company, paid); // the order already has its document
  await download(company, paid, issued, "pdf");
  fake.script.xml = "missing";
  await download(company, paid, issued, "xml");
  fake.script.xml = "ok";
  await download(company, paid, issued, "xml");
  await download(company, paid, issued, "zip");
  fake.script.pdf = "missing";
  await download(company, paid, issued, "pdf");
  fake.script.pdf = "ok";
  await check(company, paid, { saleDocumentId: issued });

  const rejectedOrder = await newOrder(company);
  const rejected = await issue(company, rejectedOrder);
  await reject(rejected);
  await check(company, rejectedOrder, { saleDocumentId: rejected });

  const refusedOrder = await newOrder(company);
  fake.script.token = "another-token";
  await issue(company, refusedOrder);
  fake.script.empresas = "down";
  await issue(company, refusedOrder);
  fake.script.empresas = "ok";
  fake.script.token = sentinel;

  const unknownOrder = await newOrder(company);
  const lost = await issue(company, unknownOrder);
  await makeUnconfirmed(lost, true);
  fake.script.consulta = () => ({ kind: "status", status: 502 });
  await check(company, unknownOrder, { saleDocumentId: lost });
  fake.script.consulta = () => null;
  await makeUnconfirmed(lost, true);
  await check(company, unknownOrder, { saleDocumentId: lost });
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "09", descripcionEstado: "RECHAZADO POR SUNAT" });
  await check(company, unknownOrder, { saleDocumentId: lost });
  fake.script.consulta = () => null;

  // Background sends: accepted, refused token, a provider rejection, a send nobody answers, and the same document sent again.
  const background = async (script: () => void, saleDocumentId: string) => {
    script();
    await sendTaxSubmissionHandler({ companyId: company.id, saleDocumentId } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
    seen(inspect((await admin.query(`SELECT status, "providerMessage" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows, { depth: 4 }));
  };
  await background(() => undefined, await issue(company, await newOrder(company)));
  const refusedSend = await issue(company, await newOrder(company));
  await background(() => { fake.script.token = "another-token"; }, refusedSend);
  fake.script.token = sentinel;
  await background(() => { fake.script.documentos = () => ({ kind: "failure", mensaje: "RUC del comprador inválido" }); }, await issue(company, await newOrder(company)));
  await background(() => { fake.script.documentos = () => ({ kind: "hang" }); }, await issue(company, await newOrder(company)));
  fake.script.documentos = () => ({ kind: "success" });
  await background(() => undefined, refusedSend);

  await issue(company, await newOrder(company), { kind: "business", buyer: factura });
  await issue(company, await newOrder(company), { kind: "business", buyer: { taxId: "12" } });
  await issue(company, await newOrder(company), { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "45678912", name: "Rosa Quispe" } });
  await issue(company, await newOrder(company, { paid: 10 }), { expectedDigest: "x" });
  await issue(company, await newOrder(company, { delivery: false }), { expectedDigest: "x" });
  await issue(company, await newOrder(company), { expectedDigest: "stale" });
  await issue(withoutProfile, await newOrder(withoutProfile), { expectedDigest: "x" });

  // Error paths: another company, malformed ids and bodies.
  const other = await newCompany();
  await card(other, paid);
  await check(other, paid, { saleDocumentId: issued });
  await download(other, paid, issued, "pdf");
  await post(company, paid, { intent: "nope" });
  await post(company, "not-an-order", { intent: "preview", kind: "consumer" });
  await check(company, paid, { saleDocumentId: "not-a-uuid" });
  await download(company, paid, "not-a-uuid", "pdf");

  // The routes did call the provider with the token, and the run produced responses and log lines to inspect.
  expect(fake.requests.some((request) => request.authorization === `Bearer ${sentinel}`)).toBe(true);
  expect(responses.length).toBeGreaterThan(40);
  expect(logged.length).toBeGreaterThan(5);
  const output = everything();
  for (const secret of [...await secretsOf(company), ...await onboardingSecretsOf(onboarded, onboardedToken)]) expect(output, `leaked ${secret.slice(0, 12)}…`).not.toContain(secret);
  // The provider did get both: the account token on the company creation, the company's own token afterwards.
  expect(fake.requests.some((request) => request.authorization === `Bearer ${accountSentinel}`)).toBe(true);
  expect(fake.requests.some((request) => request.authorization === `Bearer ${onboardedToken}`)).toBe(true);
  expect(output).not.toMatch(/Bearer\s/i);
  expect(output).not.toMatch(/authorization/i);
});

test("the provider gateway never passes the payload or the response body to the logger", async () => {
  const company = await newCompany();
  const marker = "MENSAJE-FACTPRO-MARCADOR";
  const buyer = { documentType: "national_id", documentNumber: "45678912", name: "Rosa Quispe Marcador" };
  const orders = [await newOrder(company), await newOrder(company), await newOrder(company), await newOrder(company)];
  await issue(company, orders[0]!, { buyer });
  const rejected = await issue(company, orders[1]!, { buyer });
  await reject(rejected);
  await issue(company, orders[2]!, { buyer });
  const lost = await issue(company, orders[3]!, { buyer });
  await makeUnconfirmed(lost, true);
  fake.script.consulta = () => ({ kind: "success", tipoEstado: "99", descripcionEstado: marker, numero: "B001-9999" });
  await check(company, orders[3]!, { saleDocumentId: lost });
  fake.script.consulta = () => ({ kind: "failure", mensaje: marker });
  await check(company, orders[3]!, { saleDocumentId: lost });
  await check(company, orders[1]!, { saleDocumentId: rejected });
  fake.script.consulta = () => null;
  // Background sends with the buyer's data in the document: accepted, refused with the marker, no answer.
  const sendInBackground = (saleDocumentId: string) => sendTaxSubmissionHandler({ companyId: company.id, saleDocumentId } as never, { eventId: "e", occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 });
  await sendInBackground(await issue(company, await newOrder(company), { buyer }));
  fake.script.documentos = () => ({ kind: "failure", mensaje: marker });
  await sendInBackground(await issue(company, await newOrder(company), { buyer }));
  fake.script.documentos = () => ({ kind: "hang" });
  await sendInBackground(await issue(company, await newOrder(company), { buyer }));
  fake.script.documentos = () => ({ kind: "success" });
  fake.script.xml = { kind: "xml", ruc: "20999999999" };
  const mismatched = await issue(company, await newOrder(company), { buyer });
  await settleAsIssued(admin, fake, mismatched);
  const mismatchedOrder = (await admin.query(`SELECT "orderId" FROM "SaleDocument" WHERE id = $1`, [mismatched])).rows[0].orderId as string;
  await download(company, mismatchedOrder, mismatched, "xml");

  expect(logged.length).toBeGreaterThan(3);
  const output = inspect(logged, { depth: 12, maxStringLength: null });
  for (const forbidden of [marker, "Rosa Quispe", "45678912", "Av. Larco 123", "Kira Store SAC", "hash-B001", "qr-B001", "/files/", "cliente_denominacion", "condicion_de_pago", "<Invoice", "Datos inválidos"]) {
    expect(output, `logged ${forbidden}`).not.toContain(forbidden);
  }
  const keys = new Set(logged.flatMap((args) => [...keysOf(args)]));
  for (const key of forbiddenKeys) expect(keys.has(key), `logged an object with key ${key}`).toBe(false);
});
