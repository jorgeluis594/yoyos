import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("Schema tests require administrative test credentials");
const admin = new pg.Client({ connectionString: adminUrl });
const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
const companyA = randomUUID();
const companyB = randomUUID();
const sealed = Buffer.from("sealed-access");

beforeAll(async () => {
  await admin.connect();
  await app.connect();
  for (const company of [companyA, companyB]) await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Social schema', 'PE')`, [company]);
});

afterAll(async () => {
  await admin.query(`DELETE FROM "SocialAccountConnection" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "SocialPublication" WHERE "companyId" IN ($1, $2)`, [companyA, companyB]);
  await admin.query(`DELETE FROM "Company" WHERE id IN ($1, $2)`, [companyA, companyB]);
  await admin.end();
  await app.end();
});

const connection = (company: string, overrides: Partial<{ id: string; channel: string; status: string; access: Buffer | null; lastImportSucceededAt: Date | null }> = {}) => admin.query(
  `INSERT INTO "SocialAccountConnection" (id, "companyId", channel, "accountId", "displayName", status, access, "connectedByUserId", "connectedAt", "lastImportSucceededAt", "updatedAt")
   VALUES ($1, $2, $3, 'open-id', 'Kira Store', $4, $5, 'user-1', now(), $6, now())`,
  [overrides.id ?? randomUUID(), company, overrides.channel ?? "tiktok", overrides.status ?? "connected", overrides.access === undefined ? sealed : overrides.access, overrides.lastImportSucceededAt ?? null]);

test("migration: a connection row cannot be connected without access nor reconnect with access", async () => {
  await expect(connection(companyA, { status: "connected", access: null })).rejects.toMatchObject({ constraint: "SocialAccountConnection_access_check" });
  await expect(connection(companyA, { status: "reconnect", access: sealed })).rejects.toMatchObject({ constraint: "SocialAccountConnection_access_check" });
  await expect(connection(companyA, { status: "paused", access: null })).rejects.toMatchObject({ constraint: "SocialAccountConnection_status_check" });
  await connection(companyA, { channel: "instagram", status: "reconnect", access: null });
});

test("migration: two connections of the same channel in one company are refused", async () => {
  await connection(companyB);
  await expect(connection(companyB)).rejects.toMatchObject({ code: "23505", constraint: "SocialAccountConnection_companyId_channel_key" });
  await connection(companyB, { channel: "instagram" });
});

test("migration: a connection is invisible and unwritable under another company's isolation", async () => {
  await connection(companyA, { channel: "facebook" });
  const visible = async (company: string) => {
    await app.query("BEGIN");
    try {
      await app.query(`SELECT set_config('app.company_id', $1, true)`, [company]);
      return (await app.query(`SELECT "companyId" FROM "SocialAccountConnection"`)).rows.map((row) => row.companyId);
    } finally { await app.query("ROLLBACK"); }
  };
  expect(new Set(await visible(companyA))).toEqual(new Set([companyA]));
  await app.query("BEGIN");
  await app.query(`SELECT set_config('app.company_id', $1, true)`, [companyA]);
  await expect(app.query(`INSERT INTO "SocialAccountConnection" (id, "companyId", channel, "accountId", "displayName", status, access, "connectedByUserId", "connectedAt", "updatedAt")
    VALUES ($1, $2, 'facebook', 'x', 'x', 'connected', $3, 'u', now(), now())`, [randomUUID(), companyB, sealed])).rejects.toMatchObject({ code: "42501" });
  await app.query("ROLLBACK");
});

test("the connected-accounts function lists only connected rows not imported since the given instant and returns only ids", async () => {
  const company = randomUUID();
  await admin.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Social function', 'PE')`, [company]);
  try {
    const never = randomUUID(), old = randomUUID(), fresh = randomUUID(), reconnect = randomUUID();
    await connection(company, { id: never, channel: "tiktok" });
    await connection(company, { id: old, channel: "instagram", lastImportSucceededAt: new Date("2026-12-03T10:00:00Z") });
    await connection(company, { id: fresh, channel: "facebook", lastImportSucceededAt: new Date("2026-12-04T10:00:00Z") });
    await connection(company, { id: reconnect, channel: "whatsapp", status: "reconnect", access: null });
    const result = await app.query(`SELECT * FROM public.list_connected_social_accounts($1::timestamptz)`, [new Date("2026-12-04T05:00:00Z")]);
    const mine = result.rows.filter((row) => row.companyId === company);
    expect(mine.map((row) => row.connectionId).sort()).toEqual([never, old].sort());
    expect(result.fields.map((field) => field.name)).toEqual(["companyId", "connectionId"]);
  } finally {
    await admin.query(`DELETE FROM "SocialAccountConnection" WHERE "companyId" = $1`, [company]);
    await admin.query(`DELETE FROM "Company" WHERE id = $1`, [company]);
  }
});

test("migration: a publication duration is in seconds up to 24 hours and an external id is unique per company and channel", async () => {
  const insert = (company: string, overrides: Partial<{ channel: string; durationSeconds: number | null; externalId: string | null }> = {}) => admin.query(
    `INSERT INTO "SocialPublication" (id, "companyId", channel, "contentType", "startedAt", "durationSeconds", "externalId", "updatedAt") VALUES ($1, $2, $3, 'video', now(), $4, $5, now())`,
    [randomUUID(), company, overrides.channel ?? "tiktok", overrides.durationSeconds ?? null, overrides.externalId ?? null]);
  await insert(companyA, { durationSeconds: 86_400, externalId: "7301" });
  await expect(insert(companyA, { durationSeconds: 86_401 })).rejects.toMatchObject({ constraint: "SocialPublication_durationSeconds_check" });
  await expect(insert(companyA, { durationSeconds: 0 })).rejects.toMatchObject({ constraint: "SocialPublication_durationSeconds_check" });
  await expect(insert(companyA, { externalId: "" })).rejects.toMatchObject({ constraint: "SocialPublication_externalId_check" });
  await expect(insert(companyA, { externalId: "7301" })).rejects.toMatchObject({ code: "23505" });
  await insert(companyA, { channel: "instagram", externalId: "7301" });
  await insert(companyB, { externalId: "7301" });
  await insert(companyA); await insert(companyA); // manual rows keep NULL and never collide
});
