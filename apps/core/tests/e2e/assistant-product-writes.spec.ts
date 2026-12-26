import { browserExpect, expect, prepareVerifiedCompany, test, waitForReactHydration } from "./fixtures";
import type { Page } from "@playwright/test";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const redirectUri = "https://claude.ai/api/mcp/auth_callback";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const password = "test-password-123";

async function cleanup(email: string, clientId: string | undefined, companyId: string | undefined) {
  if (clientId) await systemPrisma.oauthClient.deleteMany({ where: { clientId } });
  await systemPrisma.user.deleteMany({ where: { email } });
  if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
}

/** The agent registers itself and sends the owner's browser to authorize; the owner starts signed out. */
async function startAgentRequest(page: Page) {
  await page.route("https://claude.ai/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>Claude</p>" }));
  const registration = await page.request.post("/api/auth/oauth2/register", {
    data: { client_name: "Claude", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" },
    headers: { origin: new URL(page.url() === "about:blank" ? "http://127.0.0.1" : page.url()).origin, "x-forwarded-for": `203.0.113.${Math.floor(Math.random() * 250) + 1}` },
  });
  const { client_id: clientId } = await registration.json();
  if (typeof clientId !== "string") throw new Error(`Registration failed: ${registration.status()}`);
  await page.context().clearCookies();
  const query = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: redirectUri, scope: "orders:read offline_access",
    code_challenge: challenge, code_challenge_method: "S256", state: "s1", resource: `${new URL(page.url() === "about:blank" ? "http://127.0.0.1" : page.url()).origin}/mcp`,
  });
  return { clientId, authorizeUrl: `/api/auth/oauth2/authorize?${query}` };
}

async function connectAgent(page: Page, email: string) {
  const { clientId, authorizeUrl } = await startAgentRequest(page);
  const response = await page.goto(authorizeUrl);
  await browserExpect(page).toHaveURL(/\/login\?/);
  await browserExpect(page.getByText("Inicia sesión para conectar tu asistente.")).toBeVisible();
  await waitForReactHydration(page, "form");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await browserExpect(page).toHaveURL(/\/assistants\/authorize\?/);
  void response;
  return clientId;
}

const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

test("the owner connects an assistant with the switch on and the row says it can change products", async ({ page }) => {
  const email = `assistants-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  let clientId: string | undefined;
  try {
    await page.goto("/login");
    companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Tienda Rosa", country: "PE" });
    clientId = await connectAgent(page, email);
    await waitForReactHydration(page, "button");

    await browserExpect(page.getByText("Solo podrá ver. No cambiará nada en tu tienda.")).toBeVisible();
    const writes = page.getByRole("switch", { name: "Permitir que cambie tus productos" });
    await browserExpect(writes).not.toBeChecked();
    await writes.click();
    await browserExpect(writes).toBeChecked();
    await browserExpect(page.getByRole("heading", { level: 1 })).toHaveText("Claude quiere leer los pedidos de Tienda Rosa y leer y editar sus productos");
    await browserExpect(page.getByText("Podrá ver y también crear y editar tus productos.")).toBeVisible();

    const origin = new URL(page.url()).origin;
    await page.getByRole("button", { name: "Permitir acceso" }).click();
    const callback = await page.waitForURL(/claude\.ai\/api\/mcp\/auth_callback\?.*code=/).then(() => new URL(page.url()));
    const code = callback.searchParams.get("code")!;

    // The agent exchanges the code and is offered the ten read tools and the three writes, the writes with the write annotations.
    const tokenResponse = await page.request.post("/api/auth/oauth2/token", {
      form: { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: `${origin}/mcp` },
    });
    const tokenBody = await tokenResponse.json();
    const token: unknown = tokenBody.access_token;
    expect(typeof token, `token ${tokenResponse.status()} ${JSON.stringify(tokenBody)}`).toBe("string");
    const listed = await page.request.post("/mcp", {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    const text = await listed.text();
    const payload = JSON.parse(listed.headers()["content-type"]?.includes("text/event-stream") ? text.split("\n").find((line) => line.startsWith("data:"))!.slice(5) : text);
    const tools: { name: string; annotations: { readOnlyHint: boolean } }[] = payload.result.tools;
    expect(tools).toHaveLength(11);
    expect(tools.filter((tool) => !tool.annotations.readOnlyHint).map((tool) => tool.name)).toEqual(["crear_producto", "editar_producto", "editar_variante"]);

    await page.goto("/es-PE/settings/assistants");
    const row = page.locator("li[data-connection]");
    await browserExpect(row).toHaveCount(1);
    await browserExpect(row).toContainText("Puede ver y cambiar productos");
    await browserExpect(page.getByText(/desconéctalo y conéctalo de nuevo desde tu asistente activando el permiso/)).toHaveCount(0);
  } finally { await cleanup(email, clientId, companyId); }
});
