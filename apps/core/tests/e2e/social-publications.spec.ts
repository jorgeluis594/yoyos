import { browserExpect, expect, prepareVerifiedCompany, test, waitForReactHydration } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedMainPlaces } from "@core/tests/support/main-places";

const day = 24 * 60 * 60 * 1000;
const limaOffsetMs = 5 * 60 * 60 * 1000;
const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Monday 00:00 Lima (UTC-5, no daylight saving) of the week that contains `now`, as an instant. */
function currentMondayLima(now: Date) {
  const lima = new Date(now.getTime() - limaOffsetMs);
  const sinceMonday = (lima.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() - sinceMonday) + limaOffsetMs);
}

/** The screen adds the year when the Monday's year in Lima differs from the current year in Lima. */
const weekTitle = (monday: Date, now: Date) => {
  const lima = new Date(monday.getTime() - limaOffsetMs);
  const currentYear = new Date(now.getTime() - limaOffsetMs).getUTCFullYear();
  const year = lima.getUTCFullYear() === currentYear ? "" : ` ${lima.getUTCFullYear()}`;
  return `Semana del ${lima.getUTCDate()} ${months[lima.getUTCMonth()]}${year}`;
};

type Publication = { channel: string; contentType: string; viewCount: number | null; durationMinutes?: number };
type WeekPlan = { publications: Publication[]; newChats: number; sales: number };

// Oldest first: the three completed weeks before the current one. Publications and chats land on Wednesday at noon Lima, orders on Thursday.
const plan: WeekPlan[] = [
  { publications: [{ channel: "tiktok", contentType: "video", viewCount: 1200 }, { channel: "tiktok", contentType: "photo", viewCount: 300 }], newChats: 2, sales: 1 },
  { publications: [{ channel: "instagram", contentType: "live", viewCount: null, durationMinutes: 45 }, { channel: "tiktok", contentType: "video", viewCount: 3100 }, { channel: "whatsapp", contentType: "story", viewCount: null }, { channel: "whatsapp", contentType: "story", viewCount: null }], newChats: 3, sales: 2 },
  { publications: [{ channel: "tiktok", contentType: "video", viewCount: 4600 }], newChats: 4, sales: 3 },
];

test("a store with three weeks of publications, chats and sales sees the chart and table, and hovering a row highlights the same week in the chart", async ({ page }) => {
  const email = `social-publications-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Publicaciones de prueba", country: "PE" });
    const tenantId = companyId;
    const user = await systemPrisma.user.findUniqueOrThrow({ where: { email } });
    const now = new Date();
    const mondays = [3, 2, 1].map((weeks) => new Date(currentMondayLima(now).getTime() - weeks * 7 * day));
    const at = (monday: Date, daysAfter: number, hourLima: number) => new Date(monday.getTime() + daysAfter * day + hourLima * 60 * 60 * 1000);
    let orderNumber = 1001;
    let contactNumber = 1;
    await withTenantIsolation(tenantId, async () => {
      const chatFor = async (createdAt: Date, firstIncomingAt: Date | null) => {
        const contact = await prisma.contact.create({ data: { whatsappAccountId: "51900000000", whatsappLid: `lid-${contactNumber++}` } });
        const chat = await prisma.chat.create({ data: { contactId: contact.id, createdAt, firstIncomingAt } });
        if (firstIncomingAt) {
          await prisma.chatMessage.create({ data: { chatId: chat.id, externalId: crypto.randomUUID(), whatsappMessageId: crypto.randomUUID(), direction: "incoming", source: "contact", type: "text", text: "Hola, ¿tienen disponible?", sentAt: firstIncomingAt, receivedAt: firstIncomingAt, uploadedByUserId: user.id } });
        }
      };
      // WhatsApp was linked five weeks ago with a chat the seller opened: it counts for the link week, never as a new chat.
      await chatFor(new Date(mondays[0]!.getTime() - 14 * day), null);
      for (const [index, week] of plan.entries()) {
        const monday = mondays[index]!;
        for (const publication of week.publications) {
          await prisma.socialPublication.create({ data: { id: crypto.randomUUID(), channel: publication.channel, contentType: publication.contentType, startedAt: at(monday, 2, 12), viewCount: publication.viewCount, durationSeconds: publication.durationMinutes === undefined ? null : publication.durationMinutes * 60 } });
        }
        for (let chat = 0; chat < week.newChats; chat += 1) await chatFor(at(monday, 2, 14), at(monday, 2, 14));
        for (let sale = 0; sale < week.sales; sale += 1) {
          await prisma.order.create({ data: { branchId: await seedMainPlaces(), id: crypto.randomUUID(), number: BigInt(orderNumber++), sellerId: user.id, currency: "PEN", total: 10, itemsTotal: 10, createdAt: at(monday, 3, 15) } });
        }
      }
    });

    await page.goto("/es-PE/social-publications");
    await browserExpect(page.getByRole("heading", { name: "Publicaciones en redes", level: 1 })).toBeVisible();
    await browserExpect(page.getByRole("complementary").getByRole("link", { name: "Publicaciones en redes" })).toHaveAttribute("aria-current", "page");

    const table = page.getByRole("table");
    const rows = table.locator("tbody tr");
    await browserExpect(rows).toHaveCount(3);
    await browserExpect(table.getByRole("columnheader")).toHaveCount(6);
    // Each header is named by its metric alone (the help button's label is not read into it).
    for (const name of ["Semana", "Publicaciones", "Vistas", "Chats nuevos", "Ventas", "Ventas por chat"]) await browserExpect(table.getByRole("columnheader", { name, exact: true })).toHaveCount(1);
    // The definitions live in a help button per metric, not in a footnote.
    await page.getByRole("button", { name: "Qué significa Vistas" }).click();
    await browserExpect(page.getByRole("dialog")).toContainText("Vistas de tus videos de TikTok, actualizadas cada día.");
    await page.keyboard.press("Escape");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    // Newest first.
    await browserExpect(rows.nth(0).getByRole("rowheader")).toHaveText(weekTitle(mondays[2]!, now));
    await browserExpect(rows.nth(0).getByRole("cell")).toHaveText(["1 (1 video)", "4 600", "4", "3", "75 %"]);
    await browserExpect(rows.nth(1).getByRole("rowheader")).toHaveText(weekTitle(mondays[1]!, now));
    await browserExpect(rows.nth(1).getByRole("cell")).toHaveText(["4 (1 live · 1 video · 2 estados)", "3 100", "3", "2", "67 %"]);
    await browserExpect(rows.nth(2).getByRole("rowheader")).toHaveText(weekTitle(mondays[0]!, now));
    await browserExpect(rows.nth(2).getByRole("cell")).toHaveText(["2 (1 video · 1 foto)", "1 500", "2", "1", "50 %"]);

    const chart = page.locator('[data-slot="week-chart"]');
    await browserExpect(chart).toBeVisible();
    await browserExpect(page.locator('[data-slot="week-legend"] li')).toHaveCount(4);
    await browserExpect(page.locator('[data-slot="week-guide"]')).toHaveCount(0);

    // React derives onPointerEnter from pointer events it listens to only after hydrating: hover once the row is hydrated.
    const middle = rows.nth(1);
    await waitForReactHydration(page, 'tbody tr[data-week-index="1"]');
    await middle.hover();
    await browserExpect(middle).toHaveAttribute("data-selected", "true");
    const weekIndex = await middle.getAttribute("data-week-index");
    expect(weekIndex).toBe("1");
    await browserExpect(page.locator('[data-slot="week-guide"]')).toHaveAttribute("data-week-index", weekIndex!);
    const tooltip = page.locator('[data-slot="week-tooltip"]');
    await browserExpect(tooltip.locator('[data-slot="week-tooltip-title"]')).toHaveText(weekTitle(mondays[1]!, now));
    await browserExpect(tooltip.locator('[data-slot="week-tooltip-row"][data-series="sales"]')).toContainText("2");
    await browserExpect(rows.nth(0)).not.toHaveAttribute("data-selected", "true");

    await page.mouse.move(0, 0);
    await browserExpect(page.locator('[data-slot="week-guide"]')).toHaveCount(0);
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.socialPublication.deleteMany(); await prisma.order.deleteMany();
      await prisma.chatMessage.deleteMany(); await prisma.chat.deleteMany(); await prisma.contact.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
