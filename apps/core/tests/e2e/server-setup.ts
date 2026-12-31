import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { systemPrisma } from "@core/src/shared/infrastructure/persistance";
import { startFakeFactpro, type FakeFactpro } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { fakeCredentials } from "@core/src/features/social-publications/infrastructure/tiktok/fake-tiktok-server";
import { fakeMetaCredentials } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";

let server: ChildProcess;
let worker: ChildProcess | undefined;
let factpro: FakeFactpro | undefined;
const port = process.env.CORE_E2E_PORT ?? "4173";
// Test-only key of the sealed sender names of read payments, shared by the server and the matching worker; it protects no real data.
const senderKey = process.env.WALLET_PAYMENT_SENDER_KEY ?? "test-only-wallet-payment-sender-key";

/** The matching consumers of reports and read payments, and the one that sends receipts to the (fake) provider, in their own process as in production. Resolves once they are subscribed. */
async function startMatchingWorker() {
  const child = spawn("node", ["--import", "tsx", "tests/e2e/matching-worker.ts"], { env: { ...process.env, WALLET_PAYMENT_SENDER_KEY: senderKey, ...factpro ? { FACTPRO_API_URL: factpro.url } : {} }, stdio: ["ignore", "pipe", "inherit"] });
  worker = child;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Matching worker did not start within 60 seconds")), 60000);
    child.stdout?.on("data", (chunk) => { appendFileSync("test-results/worker.jsonl", chunk); if (String(chunk).includes("Matching worker ready")) { clearTimeout(timer); resolve(); } });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Matching worker exited with code ${code}`)); });
  });
}

export async function setup() {
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/server.jsonl", "");
  writeFileSync("test-results/worker.jsonl", "");
  // The fake Factpro the invoicing journey issues against: E2E makes no outbound call. It accepts any token and registers every document.
  factpro = await startFakeFactpro();
  server = spawn("node", ["--import", "tsx", "tests/e2e/server.ts"], { env: {
    ...process.env, PORT: port, FACTPRO_API_URL: factpro.url,
    // The fake TikTok lives in social-account-import.spec.ts (TIKTOK_API_URL, TIKTOK_AUTH_URL and TIKTOK_REDIRECT_URI come from run-tests.sh); run-tests.sh does not export the client credentials, so connecting is configured here only.
    TIKTOK_CLIENT_KEY: fakeCredentials.clientKey, TIKTOK_CLIENT_SECRET: fakeCredentials.clientSecret,
    // The fake Meta server lives in messaging-connection.spec.ts (META_API_URL comes from run-tests.sh), which also replaces Meta's script in the browser.
    META_APP_ID: fakeMetaCredentials.appId, META_APP_SECRET: fakeMetaCredentials.appSecret, META_SIGNUP_CONFIGURATION_ID: fakeMetaCredentials.configurationId,
    // The reload after the import must not see the «no publications» body that the return's load cached.
    PUBLICATION_WEEKS_CACHE_SECONDS: "0",
    WALLET_PAYMENT_SENDER_KEY: senderKey,
    R2_ENDPOINT: process.env.R2_ENDPOINT ?? `http://127.0.0.1:${Number(port) + 1000}`, // message-to-order.spec.ts serves a fake S3 here
    R2_BUCKET: process.env.R2_BUCKET ?? "test-images",
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID ?? "test",
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY ?? "test",
    R2_PUBLIC_BASE_URL: process.env.R2_PUBLIC_BASE_URL ?? `http://127.0.0.1:${port}/test-images`,
  }, stdio: ["ignore", "pipe", "inherit"] });
  server.stdout?.on("data", (chunk) => { appendFileSync("test-results/server.jsonl", chunk); process.stdout.write(chunk); });
  for (let attempt = 0; attempt < 240; attempt++) {
    if (server.exitCode !== null) { await factpro.close(); throw new Error(`Core server exited with code ${server.exitCode}`); }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/login`);
      if (response.ok) {
        try { await startMatchingWorker(); }
        catch (cause) { worker?.kill(); server.kill(); await factpro.close(); throw cause; }
        return;
      }
    } catch { /* server is still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  server.kill();
  await factpro.close();
  throw new Error("Core server did not start within 120 seconds");
}

export async function teardown() {
  await factpro?.close();
  worker?.kill();
  server?.kill();
  if (worker && worker.exitCode === null) await new Promise<void>((resolve) => worker!.once("exit", () => resolve()));
  if (server && server.exitCode === null) await new Promise<void>((resolve) => server.once("exit", () => resolve()));
  await systemPrisma.$disconnect();
}
