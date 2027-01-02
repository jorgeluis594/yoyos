import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { prisma, systemPrisma, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { createSendTeamNoticeHandler, teamNoticeDependencies } from "@core/src/features/notifications/composition";
import type { SendTeamNoticeDependencies } from "@core/src/features/notifications/application/send-team-notice";
import type { RenderedNotice } from "@core/src/features/notifications/application/send-chat-message-notice";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import { republishConfiguredDueReplies } from "@core/src/features/automatic-replies/composition";
import { asSeller, cleanupCompanies, newCompany, newOrder, type Company } from "@core/src/features/invoicing/infrastructure/sale-document-db.integration";
import { saleDocumentRepository } from "@core/src/features/invoicing/infrastructure/sale-document-repository";
import type { DocumentNumber, SaleDocumentId, Series, TaxSnapshot } from "@core/src/features/invoicing/domain/sale-document";
import { startTaxSubmission, type QueuedTaxSubmission } from "@core/src/features/invoicing/domain/tax-submission";
import { orders } from "@core/src/features/orders/composition";
import { findProductNoticeNames } from "@core/src/features/products";
import { teamNoticeText } from "@core/src/features/orders/presentation/team-notice-texts";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { SaleDocumentId as NoticeDocumentId, TeamNotice, TeamNoticeId } from "@core/src/features/orders/domain/team-notice";

const users: string[] = [];
const companies: Company[] = [];
afterAll(async () => {
  // A notice without an order does not leave with the orders, and it holds its company.
  for (const company of companies) await asSeller(company, async () => { await prisma.teamNotice.deleteMany(); });
  await systemPrisma.user.deleteMany({ where: { id: { in: users } } });
  await cleanupCompanies();
});

/** A person of the company with one phone; its token names them. */
async function phone(companyId: string, token: string, role: "admin" | "seller" | "warehouse_keeper", options: Readonly<{ locale?: "es" | "pt-BR"; active?: boolean; expired?: boolean; userId?: string }> = {}) {
  let userId = options.userId;
  if (!userId) {
    userId = randomUUID();
    users.push(userId);
    await systemPrisma.user.create({ data: { id: userId, name: token, email: `${userId}@example.test`, companyId, companyRole: role, companyAccessActive: options.active ?? true } });
  }
  const sessionId = randomUUID();
  await systemPrisma.session.create({ data: { id: sessionId, token: randomUUID(), userId, expiresAt: new Date(Date.now() + (options.expired ? -60_000 : 3_600_000)) } });
  await systemPrisma.pushDevice.create({ data: { sessionId, userId, token: `${token}-${companyId}`, platform: "android", locale: options.locale ?? "es" } });
}

async function record(company: Company, notice: TeamNotice): Promise<TeamNoticeId> {
  const recorded = await asSeller(company, () => recordTeamNotice(notice));
  if (!recorded.success || !recorded.data) throw new Error("notice not recorded");
  return recorded.data;
}

async function orderWithNumber(company: Company, number: number) {
  const id = await newOrder(company);
  // A Prisma query starts only when awaited, so it is awaited inside the company context.
  await asSeller(company, async () => { await prisma.order.update({ where: { id }, data: { number: BigInt(number) } }); });
  return id as OrderId;
}

const notIssued = (orderId: OrderId): TeamNotice => ({ kind: "document_not_issued", data: { kind: "consumer", reason: "failed" }, orderId, messageId: null,
  dedupeKey: `document_not_issued:${orderId}` });

function handler(send: (token: string) => ReturnType<SendTeamNoticeDependencies["sendPush"]> = async () => ok(null)) {
  const sent: [string, RenderedNotice][] = [];
  const run = createSendTeamNoticeHandler({
    ...teamNoticeDependencies(),
    sendPush: async (device, notice) => {
      const name = device.token.split("-")[0]!;
      const result = await send(name);
      if (result.success) sent.push([name, notice]);
      return result;
    },
  }, { findOrderNumbers: orders.findOrderNumbers, findProductNames: findProductNoticeNames, teamNoticeText });
  return { sent, run: (companyId: string, noticeId: TeamNoticeId) => run({ companyId: companyId as CompanyId, noticeId },
    { eventId: randomUUID(), occurredAt: new Date().toISOString() }, { signal: new AbortController().signal, attempt: 1 }) };
}

const sentAt = (company: Company, id: string) => asSeller(company, async () => (await prisma.teamNotice.findUniqueOrThrow({ where: { id } })).sentAt);

test("a team notice reaches administrators and sellers and not the warehouse keeper", async () => {
  const company = await newCompany();
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  await phone(company.id, "seller", "seller");
  await phone(company.id, "warehouse", "warehouse_keeper");
  await phone(company.id, "inactive", "seller", { active: false });
  await phone(company.id, "closed", "seller", { expired: true });
  const other = await newCompany();
  await phone(other.id, "stranger", "admin", { userId: other.sellerId });
  const orderId = await orderWithNumber(company, 1042);
  const id = await record(company, notIssued(orderId));

  const { run, sent } = handler();
  expect(await run(company.id, id)).toEqual(ok(undefined));
  expect(await run(company.id, id)).toEqual(ok(undefined));
  expect(sent.map(([name]) => name).sort()).toEqual(["admin", "seller"]);
  expect(sent[0]![1]).toEqual({ title: "No se emitió la boleta del pedido #1042", body: "Algo falló. Emítela en la web.",
    data: { v: 1, companyId: company.id, teamNoticeId: id }, groupKey: id });
  expect(JSON.stringify(sent)).not.toContain(orderId);
  expect(await sentAt(company, id)).not.toBeNull();
});

test("a notice about a chat does not reach the warehouse keeper either", async () => {
  const company = await newCompany();
  companies.push(company);
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  await phone(company.id, "warehouse", "warehouse_keeper");
  const orderId = await orderWithNumber(company, 1042);
  const id = await record(company, { kind: "closing_not_sent", data: {}, orderId, messageId: null, dedupeKey: `closing_not_sent:${orderId}` });

  const { run, sent } = handler();
  expect(await run(company.id, id)).toEqual(ok(undefined));
  expect(sent.map(([name]) => name)).toEqual(["admin"]);
});

test("a notice without an order is sent with its products, and repeats no push", async () => {
  const company = await newCompany();
  companies.push(company);
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  const id = await record(company, { kind: "data_missing", data: { missing: ["district"], products: [] }, orderId: null, messageId: null, dedupeKey: "data_missing" });
  const count = await record(company, { kind: "free_messages_ending", data: {}, orderId: null, messageId: null, dedupeKey: "ending" });

  const { run, sent } = handler();
  for (const noticeId of [id, count, id]) expect(await run(company.id, noticeId)).toEqual(ok(undefined));
  expect(sent.map(([, notice]) => [notice.title, notice.groupKey])).toEqual([["Faltan datos del pedido", id], ["Te quedan 200 mensajes gratis", count]]);
});

test("a notice about a document names it in the language of each phone", async () => {
  const company = await newCompany();
  await phone(company.id, "admin", "admin", { userId: company.sellerId, locale: "pt-BR" });
  const orderId = await orderWithNumber(company, 1042);
  const saleDocumentId = randomUUID() as SaleDocumentId;
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const totals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
  const document: TaxSnapshot = { kind: "consumer", series: "B001" as Series, number: 124 as DocumentNumber, issuedOn: "2026-12-01",
    issuer: { taxId: "20601234567" as never, legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as never },
    buyer: { kind: "anonymous" }, lines: [], totals, currency: "PEN", payment: "cash" };
  const submission = startTaxSubmission({ companyId: company.id as CompanyId, document: { id: saleDocumentId, orderId, kind: "consumer", series: document.series, number: document.number, totals } },
    new Date()).submission as QueuedTaxSubmission;
  expect(await asSeller(company, () => withinTransaction(() => saleDocumentRepository.insertQueuedTaxSubmission(submission, document)))).toMatchObject({ success: true });
  const id = await record(company, { kind: "document_rejected", data: { saleDocumentId: saleDocumentId as string as NoticeDocumentId }, orderId, messageId: null,
    dedupeKey: `document_rejected:${saleDocumentId}` });

  const { run, sent } = handler();
  expect(await run(company.id, id)).toEqual(ok(undefined));
  expect(sent.map(([, notice]) => notice.title)).toEqual(["A SUNAT rejeitou a boleta B001-124"]);
});

test("a provider that fails and returns gives one push, and a partial failure repeats none", async () => {
  const company = await newCompany();
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  await phone(company.id, "seller", "seller");
  const id = await record(company, notIssued(await orderWithNumber(company, 1001)));
  const down = err({ code: "PROVIDER_UNAVAILABLE" as const, message: "down", retryable: true });

  const failing = handler(async () => down);
  expect(await failing.run(company.id, id)).toMatchObject({ success: false, error: { retryable: true } });
  expect(await sentAt(company, id)).toBeNull();

  const partial = handler(async (name) => name === "admin" ? down : ok(null));
  expect(await partial.run(company.id, id)).toEqual(ok(undefined));
  expect(await partial.run(company.id, id)).toEqual(ok(undefined));
  expect(partial.sent.map(([name]) => name)).toEqual(["seller"]);
});

test("a notice about a document that no longer exists sends nothing", async () => {
  const company = await newCompany();
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  const id = await record(company, { kind: "document_to_send", data: { saleDocumentId: randomUUID() as string as NoticeDocumentId },
    orderId: await orderWithNumber(company, 1002), messageId: null, dedupeKey: "document_to_send" });
  const { run, sent } = handler();
  expect(await run(company.id, id)).toMatchObject({ success: false, error: { code: "NOTICE_NOT_SUPPORTED", retryable: false } });
  expect(sent).toEqual([]);
});

test("a notice whose publication was lost is sent by the minute job", async () => {
  const company = await newCompany();
  await phone(company.id, "admin", "admin", { userId: company.sellerId });
  const id = await record(company, notIssued(await orderWithNumber(company, 1003)));
  const published: Array<Readonly<{ companyId: string; noticeId: TeamNoticeId }>> = [];
  const minuteJob = (minutesLater: number) => republishConfiguredDueReplies(new AbortController().signal, async () => ok(undefined),
    async (payload) => { published.push(payload); return ok(undefined); }, () => new Date(Date.now() + minutesLater * 60_000));
  const own = () => published.filter((payload) => payload.companyId === company.id);

  await minuteJob(0);
  expect(own()).toEqual([]);
  expect(await minuteJob(2)).toEqual(ok(null));
  expect(own()).toEqual([{ companyId: company.id, noticeId: id }]);
  const { run, sent } = handler();
  expect(await run(company.id, id)).toEqual(ok(undefined));
  expect(sent).toHaveLength(1);
  await minuteJob(3);
  expect(own()).toHaveLength(1);
});
