import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, test } from "vitest";
import { startFakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import type { ActionFunctionArgs } from "react-router";

/** A real worker process in production mode without any email variable, on a database of its own so it serves no other test's jobs. */
const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Worker tests require administrative test credentials");

async function until(condition: () => Promise<boolean> | boolean, what: () => string, timeoutMs: number): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(what());
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

test("the worker starts and sends documents without email variables", async () => {
  const name = `tax_alerts_worker_${randomUUID().replaceAll("-", "")}`;
  const ownerUrl = new URL(adminUrl);
  ownerUrl.pathname = `/${name}`;
  const appUrl = new URL(ownerUrl);
  appUrl.username = "core_app";
  appUrl.password = "core_app_local";
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  const fake = await startFakeFactpro();
  let output = "";
  let worker: ReturnType<typeof spawn> | undefined;
  let stop: (() => Promise<unknown>) | undefined;
  try {
    execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { stdio: "pipe", env: { ...process.env, DATABASE_URL: ownerUrl.toString() } });
    execFileSync("psql", [ownerUrl.toString(), "-q", "-v", "ON_ERROR_STOP=1", "-v", "app_password=core_app_local", "-v", `dbname=${name}`, "-f", "scripts/provision-role.sql"], { stdio: "pipe" });
    // Set before any module reads them: the test process seeds and issues against the same database and fake provider as the worker.
    process.env.DATABASE_URL = appUrl.toString();
    process.env.FACTPRO_API_URL = fake.url;
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production",
      // What production already requires of the worker.
      CATALOG_BASE_URL: "https://yoyos.test", BETTER_AUTH_URL: "https://app.yoyos.test", INVOICING_SEND_TIMEOUT_MS: "800", INVOICING_ALERT_EMAIL: "founder@example.test" };
    for (const variable of ["EMAIL_TRANSPORT", "EMAIL_FROM", "RESEND_API_KEY", "SMTP_HOST", "SMTP_PORT", "VITEST"]) delete env[variable];
    worker = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
    worker.stdout!.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    worker.stderr!.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    await until(() => output.includes("Event worker ready"), () => `the worker did not start:\n${output}`, 60_000);
    expect(output.split("\n").filter((line) => line.includes('"event":"tax_submission_alerts_unconfigured"'))).toEqual([expect.stringContaining('"missing":["sender"]')]);

    const fixtures = await import("@core/src/features/invoicing/infrastructure/sale-document-db.integration");
    const { action } = await import("@core/app/routes/order-sale-documents");
    const { applicationEventBus } = await import("@core/src/composition/event-bus");
    const { provider } = applicationEventBus();
    await provider.start();
    stop = () => provider.stop();
    fake.script.token = fixtures.sentinel;
    // The provider takes the first send and never answers, so the document needs a check too.
    fake.script.documentos = async (body) => { const { serie, numero } = body as { serie: string; numero: number }; fake.documents.set(`${serie}-${numero}`, body); return { kind: "hang" }; };
    const company = await fixtures.newCompany();
    const orderId = await fixtures.newOrder(company);
    const post = (body: unknown) => fixtures.asSeller(company, () => action({ context: fixtures.contextOf(company), params: { orderId },
      request: new Request(`http://localhost/orders/${orderId}/sale-documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) } as unknown as ActionFunctionArgs));
    const { digest } = await (await post({ intent: "preview", kind: "consumer" }) as Response).json() as { digest: string };
    const saleDocumentId = randomUUID();
    await post({ intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: digest });

    const db = new pg.Client({ connectionString: ownerUrl.toString() });
    await db.connect();
    const stored = async () => (await db.query(`SELECT status, "failureReason" FROM "TaxSubmission" WHERE "saleDocumentId" = $1`, [saleDocumentId])).rows[0];
    const alerts = async () => (await db.query(`SELECT problem, status, attempts FROM "TaxSubmissionAlert"`)).rows;
    try {
      await until(async () => (await stored())?.status === "unconfirmed" && (await stored()).failureReason !== null, () => `the worker did not send:\n${output}`, 30_000);
      // The next run of each job (once a minute) records the alert, which stays pending, and then looks the document up.
      await until(async () => (await alerts()).length === 1, () => `no alert was recorded:\n${output}`, 75_000);
      expect(await alerts()).toEqual([{ problem: "unconfirmed", status: "pending", attempts: 0 }]);
      await db.query(`UPDATE "TaxSubmission" SET "nextCheckAt" = now() WHERE "saleDocumentId" = $1`, [saleDocumentId]);
      await until(async () => (await stored()).status === "issued", () => `the worker did not check:\n${output}`, 75_000);
    } finally { await db.end(); }
  } finally {
    await stop?.();
    if (worker && worker.exitCode === null) {
      const exited = new Promise((resolve) => worker!.once("exit", resolve));
      worker.kill("SIGKILL");
      await exited;
    }
    await fake.close();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
}, 240_000);
