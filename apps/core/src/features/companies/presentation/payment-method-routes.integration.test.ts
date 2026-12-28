import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";

const imageBytes = vi.hoisted(() => new Map<string, string | "down">());
vi.mock("@core/src/shared/images", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/shared/images")>();
  // The integration project has no image storage: URLs are faked, as they resolve in production.
  return { ...actual, resolvePublicImages: vi.fn(async (ids: readonly string[]) => ok({ images: ids.map((id) => ({ id, url: `https://cdn.example/${id}` })), failures: [] })), readImageBytes: vi.fn(async (imageId: string) => {
    const file = imageBytes.get(imageId);
    if (!file) return err({ code: "IMAGE_NOT_FOUND" as const, message: "missing" });
    if (file === "down") return err({ code: "IMAGE_STORAGE_UNAVAILABLE" as const, storageCode: "IMAGE_STORAGE_UNAVAILABLE" as const, message: "down" });
    const bytes = new Uint8Array(await readFile(join(import.meta.dirname, "../../../shared/images/infrastructure/qr-fixtures", file)));
    return ok({ bytes, contentType: "image/jpeg" });
  }) };
});
const reader = vi.hoisted(() => ({ down: false }));
vi.mock("@core/src/shared/images/infrastructure/qr-code-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/shared/images/infrastructure/qr-code-reader")>();
  return { ...actual, readQrCodes: async (...args: Parameters<typeof actual.readQrCodes>) =>
    reader.down ? err({ code: "QR_READER_UNAVAILABLE" as const, message: "reader down" }) : actual.readQrCodes(...args) };
});
import { log } from "@core/src/shared/infrastructure/logger";
import { app } from "@core/src/app";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Payment methods server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fixtures: { companyId: string; userId: string }[] = [];

async function call(method: string, path: string, cookie?: string, body?: unknown) {
  return fetch(`${base}/api/company/payment-methods${path}`, { method,
    headers: { origin, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}


/** Registers an image of the company whose bytes are one of the QR fixtures (or an unavailable storage). */
async function image(companyId: string, file: string | "down") {
  const id = randomUUID();
  await withTenantIsolation(companyId, async () => await prisma.image.create({ data: { id, storageKey: `test/${id}` } }));
  imageBytes.set(id, file);
  return id;
}

async function seller() {
  const companyId = randomUUID();
  const email = `payment-methods-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: "Payments", country: "PE" } }));
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  fixtures.push({ companyId, userId });
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId, companyRole: "admin" } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password }) });
  expect(login.status).toBe(200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Payment methods test session missing");
  return { companyId, cookie };
}

afterAll(async () => {
  for (const { companyId, userId } of fixtures.reverse()) await withTenantIsolation(companyId, async () => {
    await prisma.companyPaymentMethod.deleteMany();
    await prisma.image.deleteMany();
    await systemPrisma.user.delete({ where: { id: userId } });
    await prisma.company.delete({ where: { id: companyId } });
  });
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

beforeEach(() => { imageBytes.clear(); reader.down = false; });

const wallet = (imageId: string, changes: Record<string, unknown> = {}) => ({ id: randomUUID(), kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true, provider: "Yape", holder: "Rosa", imageId, ...changes });
const transfer = (changes: Record<string, unknown> = {}) => ({ id: randomUUID(), kind: "bank_transfer", name: "BCP", visibleToBuyers: true, bank: "BCP", holder: "Rosa", accountNumber: "0012", cci: null, imageId: null, ...changes });
const withoutId = (body: Record<string, unknown>) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== "id"));
const listed = async (cookie: string) => (await (await call("GET", "", cookie)).json()) as { methods: { id: string; name: string; version: number; visibleToBuyers?: boolean }[]; limit: number };
const names = async (cookie: string) => (await listed(cookie)).methods.map((method) => method.name);

/** Rows straight into the table, to fill a list without a request each. */
async function seed(companyId: string, count: number) {
  await withTenantIsolation(companyId, async () => {
    const now = new Date();
    for (let position = 0; position < count; position += 1) {
      await prisma.companyPaymentMethod.create({ data: { id: randomUUID(), kind: "bank_transfer", name: `Banco ${position}`, nameKey: `banco${position}`, visibleToBuyers: true, position,
        details: { bank: "BCP", holder: "Ana", accountNumber: "1", cci: null }, createdAt: now, updatedAt: now } });
    }
  });
}

test("creates a wallet and a transfer that GET lists in that order, and another company's GET lists nothing of them", async () => {
  expect((await call("GET", "")).status).toBe(401);
  const first = await seller();
  const second = await seller();
  const qr = await image(first.companyId, "non-uuid-qr.jpg");
  const rosa = wallet(qr);
  const created = await call("POST", "", first.cookie, rosa);
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ method: { id: rosa.id, kind: "digital_wallet", walletProvider: "yape", version: 1, image: { id: qr } } });
  expect((await call("POST", "", first.cookie, transfer())).status).toBe(201);
  expect(await names(first.cookie)).toEqual(["Yape Rosa", "BCP"]);
  expect((await listed(first.cookie)).limit).toBe(20);
  expect(await listed(second.cookie)).toMatchObject({ methods: [] });
});

test("lists a wallet whose image URL cannot be resolved without that URL and logs it, instead of answering 500", async () => {
  const first = await seller();
  const qr = await image(first.companyId, "non-uuid-qr.jpg");
  const rosa = wallet(qr);
  expect((await call("POST", "", first.cookie, rosa)).status).toBe(201);
  const images = await import("@core/src/shared/images");
  vi.mocked(images.resolvePublicImages).mockResolvedValueOnce(ok({ images: [], failures: [{ id: qr, code: "IMAGE_NOT_FOUND" }] } as never));
  const error = vi.spyOn(log, "error");
  const response = await call("GET", "", first.cookie);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ methods: [{ id: rosa.id, name: "Yape Rosa", image: { id: qr } }] });
  expect(body.methods[0].image).not.toHaveProperty("url");
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "unable_to_read_payment_methods", operation: "list_payment_method_image_urls", errorCode: "IMAGE_URL_UNAVAILABLE", missingImages: 1 }), expect.any(String));
  error.mockRestore();
});

test("gives the wallet number only to the web and keeps it when an installed app edits the wallet", async () => {
  const { cookie, companyId } = await seller();
  const qr = await image(companyId, "non-uuid-qr.jpg");
  const rosa = wallet(qr, { phone: "987 654 321" });
  const created = await call("POST", "", cookie, rosa);
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ method: { phone: "987 654 321" } });
  const forWeb = async () => (await (await call("GET", "?include=card", cookie)).json()).methods[0];
  expect(await forWeb()).toMatchObject({ phone: "987 654 321" });
  const installed = await call("GET", "", cookie);
  expect(installed.status).toBe(200);
  expect((await installed.json()).methods[0]).not.toHaveProperty("phone");
  // An app that does not know the number sends no key and could not read it in the answer.
  const known = withoutId(wallet(qr));
  const edited = await call("PUT", `/${rosa.id}`, cookie, { ...known, name: "Yape de Rosa", version: 1 });
  expect(edited.status).toBe(200);
  expect((await edited.json()).method).not.toHaveProperty("phone");
  expect(await forWeb()).toMatchObject({ name: "Yape de Rosa", phone: "987 654 321" });
  expect((await call("PUT", `/${rosa.id}`, cookie, { ...known, phone: null, version: 2 })).status).toBe(200);
  expect(await forWeb()).not.toHaveProperty("phone");
});

test("lists no methods of another company through GET /api/company/payment-methods", async () => {
  const mine = await seller();
  const other = await seller();
  await seed(other.companyId, 2);
  expect((await listed(mine.cookie)).methods).toEqual([]);
  expect((await listed(other.cookie)).methods).toHaveLength(2);
  const foreign = (await listed(other.cookie)).methods[0]!;
  expect((await call("DELETE", `/${foreign.id}`, mine.cookie)).status).toBe(404);
  expect((await call("PUT", `/${foreign.id}`, mine.cookie, { ...withoutId(transfer()), version: 1 })).status).toBe(404);
  expect((await call("PUT", `/${foreign.id}/visibility`, mine.cookie, { visibleToBuyers: false })).status).toBe(404);
  expect((await listed(other.cookie)).methods).toHaveLength(2);
});

test("refuses a second current method with the same name key and allows the name of a deleted one", async () => {
  const { cookie, companyId } = await seller();
  const qr = await image(companyId, "non-uuid-qr.jpg");
  const rosa = wallet(qr);
  expect((await call("POST", "", cookie, rosa)).status).toBe(201);
  const taken = await call("POST", "", cookie, wallet(qr, { name: " yape  rosa " }));
  expect(taken.status).toBe(422);
  expect(await taken.json()).toMatchObject({ code: "PAYMENT_METHOD_NAME_TAKEN" });
  expect((await call("DELETE", `/${rosa.id}`, cookie)).status).toBe(204);
  expect((await call("POST", "", cookie, wallet(qr, { name: "yape rosa" }))).status).toBe(201);
  expect(await names(cookie)).toEqual(["yape rosa"]);
});

test("answers 409 already exists with the stored method on a repeated create and leaves one row", async () => {
  const { cookie, companyId } = await seller();
  const body = transfer();
  expect((await call("POST", "", cookie, body)).status).toBe(201);
  const again = await call("POST", "", cookie, body);
  expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({ code: "PAYMENT_METHOD_ALREADY_EXISTS", method: { id: body.id, name: "BCP", version: 1 } });
  expect(await names(cookie)).toEqual(["BCP"]);
  // A repeat after the method was deleted still says it exists, without a method.
  expect((await call("DELETE", `/${body.id}`, cookie)).status).toBe(204);
  const afterDelete = await call("POST", "", cookie, body);
  expect(afterDelete.status).toBe(409);
  expect(await afterDelete.json()).toMatchObject({ code: "PAYMENT_METHOD_ALREADY_EXISTS" });
  expect(companyId).toBeTruthy();
});

test("answers 400 for a created id that belongs to another company without saying so", async () => {
  const mine = await seller();
  const other = await seller();
  const foreign = transfer();
  expect((await call("POST", "", other.cookie, foreign)).status).toBe(201);
  const response = await call("POST", "", mine.cookie, { ...foreign, name: "Otro" });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "INVALID_INPUT" });
  expect(await names(mine.cookie)).toEqual([]);
});

test("answers 422 on the 21st create and serializes two concurrent creates so the limit and positions hold", async () => {
  const { cookie, companyId } = await seller();
  await seed(companyId, 20);
  const refused = await call("POST", "", cookie, transfer({ name: "Uno más" }));
  expect(refused.status).toBe(422);
  expect(await refused.json()).toMatchObject({ code: "PAYMENT_METHODS_LIMIT_REACHED" });
  const room = await seller();
  await seed(room.companyId, 19);
  const answers = await Promise.all([call("POST", "", room.cookie, transfer({ name: "Carrera A" })), call("POST", "", room.cookie, transfer({ name: "Carrera B" }))]);
  expect(answers.map((answer) => answer.status).sort()).toEqual([201, 422]);
  const positions = await withTenantIsolation(room.companyId, async () => (await prisma.companyPaymentMethod.findMany({ select: { position: true } })).map((row) => row.position).sort((a, b) => a - b));
  expect(positions).toEqual(Array.from({ length: 20 }, (_, index) => index));
});

test("two concurrent creates of different methods get consecutive positions", async () => {
  const { cookie, companyId } = await seller();
  const answers = await Promise.all([call("POST", "", cookie, transfer({ name: "A" })), call("POST", "", cookie, transfer({ name: "B" })), call("POST", "", cookie, transfer({ name: "C" }))]);
  expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201]);
  const positions = await withTenantIsolation(companyId, async () => (await prisma.companyPaymentMethod.findMany({ select: { position: true } })).map((row) => row.position).sort());
  expect(positions).toEqual([0, 1, 2]);
});

test("lets only one of two updates with the same version win", async () => {
  const { cookie } = await seller();
  const body = transfer();
  expect((await call("POST", "", cookie, body)).status).toBe(201);
  const answers = await Promise.all([call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "BCP uno", version: 1 }), call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "BCP dos", version: 1 })]);
  expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
  const [method] = (await listed(cookie)).methods;
  expect(method?.version).toBe(2);
});

test("answers 409 changed on an edit with an old version and on an edit after a delete in another tab", async () => {
  const { cookie } = await seller();
  const body = transfer();
  await call("POST", "", cookie, body);
  expect((await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "BCP nuevo", version: 1 })).status).toBe(200);
  const stale = await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "BCP viejo", version: 1 });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "PAYMENT_METHOD_CHANGED" });
  expect((await call("DELETE", `/${body.id}`, cookie)).status).toBe(204);
  const afterDelete = await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "BCP tab", version: 2 });
  expect(afterDelete.status).toBe(409);
  expect(await afterDelete.json()).toMatchObject({ code: "PAYMENT_METHOD_CHANGED" });
  expect(await names(cookie)).toEqual([]);
});

test("refuses an update that changes the kind and answers 404 for an unknown id and 400 for a malformed one", async () => {
  const { cookie } = await seller();
  const body = transfer();
  await call("POST", "", cookie, body);
  const kind = await call("PUT", `/${body.id}`, cookie, { kind: "cash", name: "BCP", version: 1 });
  expect(kind.status).toBe(400);
  expect((await call("PUT", `/${randomUUID()}`, cookie, { ...withoutId(body), version: 1 })).status).toBe(404);
  expect((await call("PUT", "/not-a-uuid", cookie, { ...withoutId(body), version: 1 })).status).toBe(400);
  expect((await call("DELETE", "/not-a-uuid", cookie)).status).toBe(400);
});

test("edits a wallet's name while the QR checker is unavailable when the image is unchanged, and reads a changed image", async () => {
  const { cookie, companyId } = await seller();
  const qr = await image(companyId, "non-uuid-qr.jpg");
  const body = wallet(qr);
  await call("POST", "", cookie, body);
  reader.down = true;
  const renamed = await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), name: "Yape Carla", version: 1 });
  expect(renamed.status).toBe(200);
  expect(await renamed.json()).toMatchObject({ method: { name: "Yape Carla", version: 2 } });
  const other = await image(companyId, "one-qr.jpg");
  const changed = await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), imageId: other, version: 2 });
  expect(changed.status).toBe(503);
  expect(await changed.json()).toMatchObject({ code: "QR_CHECK_UNAVAILABLE" });
  reader.down = false;
  expect((await call("PUT", `/${body.id}`, cookie, { ...withoutId(body), imageId: await image(companyId, "no-qr.jpg"), version: 2 })).status).toBe(400);
});

test("refuses a wallet whose image holds no QR, is another company's or cannot be checked, and saves nothing", async () => {
  const mine = await seller();
  const other = await seller();
  const noQr = await call("POST", "", mine.cookie, wallet(await image(mine.companyId, "no-qr.jpg")));
  expect(noQr.status).toBe(400);
  expect(await noQr.json()).toMatchObject({ code: "INVALID_PAYMENT_QR" });
  const foreign = await call("POST", "", mine.cookie, wallet(await image(other.companyId, "non-uuid-qr.jpg")));
  expect(foreign.status).toBe(400);
  expect(await foreign.json()).toMatchObject({ code: "INVALID_INPUT" });
  reader.down = true;
  const down = await call("POST", "", mine.cookie, wallet(await image(mine.companyId, "non-uuid-qr.jpg")));
  expect(down.status).toBe(503);
  expect(await down.json()).toMatchObject({ code: "QR_CHECK_UNAVAILABLE" });
  expect(await names(mine.cookie)).toEqual([]);
});

test("rewrites positions on reorder, refuses a stale list and repeated ids, and routes PUT /order to the reorder and never to an edit", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = [transfer({ name: "A" }), transfer({ name: "B" }), transfer({ name: "C" })];
  for (const body of [a, b, c]) await call("POST", "", cookie, body);
  const reordered = await call("PUT", "/order", cookie, { ids: [c.id, a.id, b.id] });
  expect(reordered.status).toBe(200);
  expect((await reordered.json()).methods.map((method: { name: string }) => method.name)).toEqual(["C", "A", "B"]);
  expect(await names(cookie)).toEqual(["C", "A", "B"]);
  const versions = (await listed(cookie)).methods.map((method) => method.version);
  expect(versions).toEqual([1, 1, 1]);
  const stale = await call("PUT", "/order", cookie, { ids: [a.id, b.id] });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ code: "PAYMENT_METHODS_CHANGED" });
  expect((await call("PUT", "/order", cookie, { ids: [a.id, a.id, b.id] })).status).toBe(400);
  expect((await call("PUT", "/order", cookie, { ids: [] })).status).toBe(400);
  // After a delete in another tab the old full list is stale.
  expect((await call("DELETE", `/${b.id}`, cookie)).status).toBe(204);
  expect((await call("PUT", "/order", cookie, { ids: [c.id, a.id, b.id] })).status).toBe(409);
  expect(await withTenantIsolation(companyId, async () => (await prisma.companyPaymentMethod.findMany({ where: { name: "order" } })).length)).toBe(0);
});

test("keeps a deleted method readable for payments and out of every list, deleting twice answers 204 both times", async () => {
  const { cookie, companyId } = await seller();
  const body = transfer();
  await call("POST", "", cookie, body);
  expect((await call("DELETE", `/${body.id}`, cookie)).status).toBe(204);
  expect((await call("DELETE", `/${body.id}`, cookie)).status).toBe(204);
  expect(await names(cookie)).toEqual([]);
  const hiddenAfterDelete = await call("PUT", `/${body.id}/visibility`, cookie, { visibleToBuyers: false });
  expect(hiddenAfterDelete.status).toBe(409);
  expect(await hiddenAfterDelete.json()).toMatchObject({ code: "PAYMENT_METHOD_CHANGED" });
  expect((await call("PUT", `/${randomUUID()}/visibility`, cookie, { visibleToBuyers: false })).status).toBe(404);
  const { companyPaymentMethods } = await import("@core/src/features/companies/composition");
  const found = await withTenantIsolation(companyId, () => companyPaymentMethods.findForPayments(companyId, [body.id]));
  expect(found).toMatchObject({ success: true });
  expect(found.success && found.data.get(body.id as never)).toMatchObject({ name: "BCP", kind: "bank_transfer" });
  expect((await call("DELETE", `/${randomUUID()}`, cookie)).status).toBe(404);
});

test("changes the visibility of a transfer and refuses it for cash", async () => {
  const { cookie } = await seller();
  const bank = transfer();
  const cash = { id: randomUUID(), kind: "cash", name: "Efectivo" };
  await call("POST", "", cookie, bank);
  const created = await call("POST", "", cookie, { ...cash, visibleToBuyers: true });
  expect(created.status).toBe(400);
  expect((await call("POST", "", cookie, cash)).status).toBe(201);
  const hidden = await call("PUT", `/${bank.id}/visibility`, cookie, { visibleToBuyers: false });
  expect(hidden.status).toBe(200);
  expect(await hidden.json()).toMatchObject({ method: { visibleToBuyers: false, version: 2 } });
  const refused = await call("PUT", `/${cash.id}/visibility`, cookie, { visibleToBuyers: true });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "INVALID_INPUT" });
});

test("POST qr-checks answers not_a_qr for a landscape photo, verified for a QR and 400 for another company's image", async () => {
  const mine = await seller();
  const other = await seller();
  expect(await (await call("POST", "/qr-checks", mine.cookie, { imageId: await image(mine.companyId, "no-qr.jpg") })).json()).toEqual({ status: "not_a_qr" });
  expect(await (await call("POST", "/qr-checks", mine.cookie, { imageId: await image(mine.companyId, "one-qr.jpg") })).json()).toEqual({ status: "verified" });
  expect((await call("POST", "/qr-checks", mine.cookie, { imageId: await image(other.companyId, "one-qr.jpg") })).status).toBe(400);
  expect((await call("POST", "/qr-checks", mine.cookie, { imageId: "not-a-uuid" })).status).toBe(400);
});

test("logs every management outcome with its fields and never the texts the seller typed", async () => {
  const { cookie, companyId } = await seller();
  const info = vi.spyOn(log, "info");
  try {
    const qr = await image(companyId, "non-uuid-qr.jpg");
    const rosa = wallet(qr, { holder: "Titular Secreto", provider: "Yape" });
    const bank = transfer({ accountNumber: "99887766" });
    await call("POST", "", cookie, rosa);
    await call("POST", "", cookie, bank);
    await call("POST", "", cookie, wallet(qr, { name: "yape rosa" }));
    await call("PUT", `/${rosa.id}`, cookie, { ...withoutId(rosa), name: "Yape Nuevo", version: 1 });
    await call("PUT", `/${bank.id}/visibility`, cookie, { visibleToBuyers: false });
    await call("PUT", "/order", cookie, { ids: [bank.id, rosa.id] });
    await call("DELETE", `/${bank.id}`, cookie);
    await call("DELETE", `/${bank.id}`, cookie);
    const events = info.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => typeof fields.event === "string" && /^payment_method/.test(fields.event as string));
    const byEvent = (event: string) => events.filter((fields) => fields.event === event);
    expect(byEvent("payment_method_created")).toMatchObject([
      { companyId, paymentMethodId: rosa.id, kind: "digital_wallet", visibleToBuyers: true, methodsCount: 1, qr: "read", qrDurationMs: expect.any(Number) },
      { paymentMethodId: bank.id, kind: "bank_transfer", methodsCount: 2, qr: "none", qrDurationMs: null }]);
    expect(byEvent("payment_method_refused")).toMatchObject([{ companyId, operation: "create", errorCode: "PAYMENT_METHOD_NAME_TAKEN" }]);
    expect(byEvent("payment_method_updated")).toMatchObject([{ companyId, paymentMethodId: rosa.id, kind: "digital_wallet", qr: "reused", qrDurationMs: null }]);
    expect(byEvent("payment_method_visibility_changed")).toMatchObject([{ companyId, paymentMethodId: bank.id, visibleToBuyers: false }]);
    expect(byEvent("payment_methods_reordered")).toMatchObject([{ companyId, methodsCount: 2 }]);
    expect(byEvent("payment_method_deleted")).toMatchObject([{ paymentMethodId: bank.id, kind: "bank_transfer", alreadyDeleted: false }, { paymentMethodId: bank.id, kind: null, alreadyDeleted: true }]);
    for (const fields of events) expect(typeof fields.userId).toBe("string");
    const text = JSON.stringify(events);
    for (const secret of ["Titular Secreto", "99887766", "Yape Nuevo", "cdn.example"]) expect(text).not.toContain(secret);
  } finally { info.mockRestore(); }
});
