import { afterAll, beforeAll } from "vitest";
import { browserExpect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { fakeCredentials, scriptedVideos, startFakeTikTokServer, type FakeTikTok } from "@core/src/features/social-publications/infrastructure/tiktok/fake-tiktok-server";

// The consuming runtime of this process reads the adapter's environment when it is first imported, so the credentials are set before the dynamic imports in beforeAll.
// run-tests.sh points TIKTOK_API_URL and TIKTOK_AUTH_URL at TIKTOK_FAKE_PORT (4940 by default) and TIKTOK_REDIRECT_URI at the E2E server's /tiktok/callback.
process.env.TIKTOK_CLIENT_KEY = fakeCredentials.clientKey;
process.env.TIKTOK_CLIENT_SECRET = fakeCredentials.clientSecret;
const fakePort = Number(process.env.TIKTOK_FAKE_PORT ?? "4940");

const day = 24 * 60 * 60 * 1000;
const limaOffsetMs = 5 * 60 * 60 * 1000;
const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Monday 00:00 Lima (UTC-5, no daylight saving) of the week that contains `now`, as an instant. */
function currentMondayLima(now: Date) {
  const lima = new Date(now.getTime() - limaOffsetMs);
  const sinceMonday = (lima.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() - sinceMonday) + limaOffsetMs);
}
const weekTitle = (monday: Date, now: Date) => {
  const lima = new Date(monday.getTime() - limaOffsetMs);
  const currentYear = new Date(now.getTime() - limaOffsetMs).getUTCFullYear();
  const year = lima.getUTCFullYear() === currentYear ? "" : ` ${lima.getUTCFullYear()}`;
  return `Semana del ${lima.getUTCDate()} ${months[lima.getUTCMonth()]}${year}`;
};

/** The expected week and the «Actualizado hoy» label come from one `now`; a run that crossed midnight Lima would change both, so the test waits that moment out. */
async function waitOutMidnightLima() {
  const limaClock = () => new Date(Date.now() - limaOffsetMs);
  const secondsToMidnight = () => 86_400 - (limaClock().getUTCHours() * 3600 + limaClock().getUTCMinutes() * 60 + limaClock().getUTCSeconds());
  if (secondsToMidnight() < 180) await new Promise((resolve) => setTimeout(resolve, (secondsToMidnight() + 5) * 1000));
}

let tiktok: FakeTikTok;
let runtime: ReturnType<typeof import("@core/src/composition/event-bus")["createEventBusRuntime"]>;
const globalEvents = globalThis as typeof globalThis & { __yoyosEvents?: typeof runtime };

beforeAll(async () => {
  tiktok = await startFakeTikTokServer({ port: fakePort });
  // Consume social_account_import_requested in this process with the real bus and handler; the server only publishes.
  const { createEventBusRuntime } = await import("@core/src/composition/event-bus");
  runtime = createEventBusRuntime(true);
  globalEvents.__yoyosEvents = runtime;
  await runtime.provider.start();
  const { bootstrapEventHandlers, eventHandlers } = await import("@core/src/composition/event-handlers");
  const subscribed = await bootstrapEventHandlers(runtime.provider, eventHandlers)();
  if (!subscribed.success) throw new Error(subscribed.error.message);
});
afterAll(async () => {
  await runtime?.provider.stop();
  delete globalEvents.__yoyosEvents;
  await tiktok?.close();
  await systemPrisma.$disconnect();
});

test("an owner connects TikTok, the first import brings her videos and the header control shows her account after reloading", async ({ page }) => {
  const email = `social-import-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Kira", companyName: "Kira Store", country: "PE" });
    await waitOutMidnightLima();
    const now = new Date();
    // One video each on the Wednesday noon (Lima) of the three completed weeks, newest first: the table needs three completed weeks from the first publication.
    const mondays = [3, 2, 1].map((weeks) => new Date(currentMondayLima(now).getTime() - weeks * 7 * day));
    const lastMonday = mondays[2]!;
    // The table also needs a first WhatsApp message, and its week does not count, so the store has one from the week before the first video.
    const user = await systemPrisma.user.findUniqueOrThrow({ where: { email } });
    await withTenantIsolation(companyId, async () => {
      const receivedAt = new Date(mondays[0]!.getTime() - 7 * day);
      const contact = await prisma.contact.create({ data: { whatsappAccountId: "51900000000", whatsappLid: "lid-1" } });
      const chat = await prisma.chat.create({ data: { contactId: contact.id, createdAt: receivedAt, firstIncomingAt: receivedAt } });
      await prisma.chatMessage.create({ data: { chatId: chat.id, externalId: crypto.randomUUID(), whatsappMessageId: crypto.randomUUID(), direction: "incoming", source: "contact", type: "text", text: "Hola, ¿tienen disponible?", sentAt: receivedAt, receivedAt, uploadedByUserId: user.id } });
    });
    tiktok.reset();
    tiktok.script.displayName = "Kira Store";
    tiktok.videos.push(...scriptedVideos(3).map((video, index) => ({ ...video, create_time: Math.floor((mondays[2 - index]!.getTime() + 2 * day + 12 * 60 * 60 * 1000) / 1000) })));

    await page.goto("/es-PE/social-publications");
    await browserExpect(page.getByText("Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.")).toBeVisible();
    await page.getByRole("button", { name: "Conectar TikTok" }).click();

    // TikTok's authorize page (the fake) redirects to /tiktok/callback, which returns to the starting locale.
    await page.waitForURL(/\/es-PE\/social-publications\?connection=connected/);
    await browserExpect(page.getByText("Conectaste TikTok como Kira Store. Estamos trayendo tus videos.")).toBeVisible();

    // The import runs in this process; reloading shows the header control with the imported week.
    const connected = page.getByRole("button", { name: "TikTok · Kira Store" });
    const week = page.getByRole("table").locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: weekTitle(lastMonday, now) }) });
    await browserExpect(async () => {
      await page.goto("/es-PE/social-publications");
      await browserExpect(connected).toBeVisible({ timeout: 1000 });
      await browserExpect(week).toHaveCount(1, { timeout: 1000 });
    }).toPass({ timeout: 60000 });
    await browserExpect(week.getByRole("cell").first()).toHaveText("1 (1 video)");
    await browserExpect(week.getByRole("cell").nth(1)).toHaveText("1 000");
    await connected.click();
    await browserExpect(page.getByRole("dialog", { name: "Conexión con TikTok" })).toContainText(/Actualizado hoy/);
    await browserExpect(page.getByText("Conectaste TikTok como Kira Store")).toHaveCount(0);

    const stored = await withTenantIsolation(companyId, async () => await prisma.socialPublication.count({ where: { channel: "tiktok", contentType: "video" } }));
    browserExpect(stored).toBe(3);
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.socialPublication.deleteMany();
      await prisma.chatMessage.deleteMany(); await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
      await prisma.socialAccountConnection.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId! } });
    });
  }
}, 120000);
