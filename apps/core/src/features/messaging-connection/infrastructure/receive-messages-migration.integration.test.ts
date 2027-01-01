import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL!;
const admin = new pg.Client({ connectionString: adminUrl });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const companies: string[] = [];

beforeAll(async () => {
  expect(adminUrl, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await admin.connect();
  await app.connect();
});
afterAll(async () => {
  for (const table of ["LinkedStoreNumber", "MessagingNumberMark", "MessagingConnection", "ChatMessage", "Order", "Chat", "Contact", "Image", "Branch", "Warehouse"])
    await admin.query(`DELETE FROM "${table}" WHERE "companyId" = ANY($1)`, [companies]);
  await admin.query(`DELETE FROM "Company" WHERE id = ANY($1)`, [companies]);
  await app.end();
  await admin.end();
});

async function insert(db: pg.Client, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  await db.query(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`, Object.values(row));
}

/** A company with its main branch, one contact and its chat, as existing rows. */
async function seedChat() {
  const company = randomUUID();
  const contact = randomUUID();
  const chat = randomUUID();
  await insert(admin, "Company", { id: company, name: "Kira Store", country: "PE" });
  // The company's main branch shares its id, as the order rows below name it.
  await insert(admin, "Warehouse", { id: company, companyId: company, name: "Principal", nameKey: "principal" });
  await insert(admin, "Branch", { id: company, companyId: company, name: "Principal", nameKey: "principal", warehouseId: company, isMain: true });
  await insert(admin, "Contact", { id: contact, companyId: company, whatsappAccountId: "1@lid", whatsappLid: "2@lid", updatedAt: new Date() });
  await insert(admin, "Chat", { id: chat, companyId: company, contactId: contact });
  return { company, contact, chat };
}

const message = (company: string, chat: string, content: Record<string, unknown>) => {
  const id = randomUUID();
  return { id, companyId: company, chatId: chat, externalId: id, whatsappMessageId: id, direction: "incoming", source: "contact", receivedAt: new Date(), uploadedByUserId: "seller", ...content };
};
const order = (company: string, number: number, origin: Record<string, unknown>) =>
  ({ id: randomUUID(), companyId: company, branchId: company, number, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date(), ...origin });
const connection = (company: string, externalNumberId: string) => ({
  id: randomUUID(), companyId: company, phoneNumber: `+519${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, externalAccountId: "1", externalNumberId,
  status: "connected", access: Buffer.from([0]), connectedAt: new Date(), updatedAt: new Date(),
});

test("a contact needs one complete identity", async () => {
  const { company } = await seedChat();
  companies.push(company);
  const contact = (identity: Record<string, unknown>) => insert(admin, "Contact", { id: randomUUID(), companyId: company, updatedAt: new Date(), ...identity });

  await expect(contact({})).rejects.toMatchObject({ constraint: "Contact_identity_present" });
  await expect(contact({ whatsappAccountId: "1@lid", externalStorePhone: "+51911111111", externalUserId: "a" })).rejects.toMatchObject({ constraint: "Contact_whatsapp_identity_check" });
  await expect(contact({ whatsappAccountId: "1@lid", whatsappLid: "3@lid", externalUserId: "b" })).rejects.toMatchObject({ constraint: "Contact_external_identity_check" });
  await contact({ externalStorePhone: "+51911111111", externalUserId: "c" });
  await expect(contact({ externalStorePhone: "+51911111111", externalUserId: "c" })).rejects.toMatchObject({ constraint: "Contact_companyId_externalStorePhone_externalUserId_key" });
});

test("an image has its file or a photo state, and a text neither", async () => {
  const { company, chat } = await seedChat();
  companies.push(company);
  const image = randomUUID();
  await insert(admin, "Image", { id: image, companyId: company, storageKey: "messages/one" });
  const add = (content: Record<string, unknown>) => insert(admin, "ChatMessage", message(company, chat, content));
  const refused = { constraint: "ChatMessage_content_check" };

  await expect(add({ type: "image" })).rejects.toMatchObject(refused);
  await expect(add({ type: "image", imageId: image, photoState: "pending" })).rejects.toMatchObject(refused);
  await expect(add({ type: "image", photoState: "lost" })).rejects.toMatchObject(refused);
  await expect(add({ type: "text", text: "hola", photoState: "pending" })).rejects.toMatchObject(refused);
  await add({ type: "image", photoState: "pending", uploadedByUserId: null });
  await add({ type: "image", photoState: "unavailable" });
  await add({ type: "text", text: "hola", pairedMessageId: "other" });
  await expect(add({ type: "text", text: "hola", pairedMessageId: "other" })).rejects.toMatchObject({ constraint: "ChatMessage_companyId_chatId_pairedMessageId_key" });
});

test("an order without a seller comes from the catalog or a chat", async () => {
  const { company, chat } = await seedChat();
  companies.push(company);

  await expect(insert(admin, "Order", order(company, 1001, {}))).rejects.toMatchObject({ constraint: "Order_seller_present" });
  await insert(admin, "Order", order(company, 1001, { chatId: chat }));
});

test("a company sees only its linked numbers and number marks, and the searches across companies answer the app role", async () => {
  const kira = (await seedChat()).company;
  const marta = (await seedChat()).company;
  companies.push(kira, marta);
  const number = randomUUID();
  await insert(admin, "LinkedStoreNumber", { companyId: marta, whatsappAccountId: "9@lid", phoneNumber: "+51988111222", reportedAt: new Date() });
  await insert(admin, "MessagingNumberMark", { id: randomUUID(), companyId: marta, externalNumberId: number, kind: "connecting", at: new Date() });
  const connected = connection(marta, number);
  await insert(admin, "MessagingConnection", { ...connected, historyRequestDueAt: new Date(Date.now() - 60_000) });

  await app.query("SELECT set_config('app.company_id', $1, false)", [kira]);
  for (const table of ["LinkedStoreNumber", "MessagingNumberMark"]) expect((await app.query(`SELECT * FROM "${table}"`)).rows).toEqual([]);
  await expect(insert(app, "LinkedStoreNumber", { companyId: marta, whatsappAccountId: "8@lid", phoneNumber: "+51988111222", reportedAt: new Date() }))
    .rejects.toMatchObject({ code: "42501" });
  await app.query("SELECT set_config('app.company_id', $1, false)", [marta]);
  for (const table of ["LinkedStoreNumber", "MessagingNumberMark"]) expect((await app.query(`SELECT * FROM "${table}"`)).rows).toHaveLength(1);

  await app.query("SELECT set_config('app.company_id', '', false)");
  const found = async (query: string, value: unknown) => (await app.query(query, [value])).rows;
  expect(await found("SELECT * FROM public.find_messaging_number_holders($1)", number))
    .toEqual([{ companyId: marta, connectionId: connected.id, status: "connected", connectedAt: connected.connectedAt, disconnectedAt: null, phoneNumber: connected.phoneNumber }]);
  expect(await found("SELECT * FROM public.find_messaging_number_marks($1)", number)).toEqual([{ companyId: marta, kind: "connecting", at: expect.any(Date) }]);
  expect(await found("SELECT * FROM public.find_connected_number_company($1)", connected.phoneNumber)).toEqual([{ companyId: marta }]);
  expect(await found("SELECT * FROM public.list_due_history_requests($1)", new Date())).toContainEqual({ companyId: marta, connectionId: connected.id });
});
