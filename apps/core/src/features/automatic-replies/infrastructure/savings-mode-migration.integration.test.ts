import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const savingsMigration = migrations.findIndex((name) => name.endsWith("_make_takes_order_the_default_reply_mode"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

test("«Apagado» of the old switch becomes «Solo toma el pedido»; the other options stay", async () => {
  expect(savingsMigration).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `savings_mode_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    migrate(url.toString(), migrations.slice(0, savingsMigration));
    const [off, attends, takes, fresh] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const companyId of [off, attends, takes, fresh]) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    const chosen = new Date("2027-01-01T10:00:00.000Z");
    await db.query(`INSERT INTO "AutomaticReplySettings" ("companyId", mode, "switchedOnAt", keyword, "updatedAt")
      VALUES ($1, 'off', NULL, 'bot', now()), ($2, 'attends', $4, NULL, now()), ($3, 'takes_order', $4, NULL, now())`, [off, attends, takes, chosen]);

    migrate(url.toString(), migrations.slice(savingsMigration, savingsMigration + 1));

    const row = async (companyId: string) => (await db.query(`SELECT mode, keyword, "switchedOnAt" IS NULL AS undated FROM "AutomaticReplySettings" WHERE "companyId" = $1`, [companyId])).rows[0];
    expect(await row(off)).toEqual({ mode: "takes_order", keyword: "bot", undated: true });
    expect(await row(attends)).toEqual({ mode: "attends", keyword: null, undated: false });
    expect(await row(takes)).toEqual({ mode: "takes_order", keyword: null, undated: false });

    await db.query(`INSERT INTO "AutomaticReplySettings" ("companyId", "updatedAt") VALUES ($1, now())`, [fresh]);
    expect(await row(fresh)).toEqual({ mode: "takes_order", keyword: null, undated: true });
    const change = (companyId: string, set: string) => db.query(`UPDATE "AutomaticReplySettings" SET ${set} WHERE "companyId" = $1`, [companyId]);
    await expect(change(attends, `"switchedOnAt" = NULL`)).rejects.toThrow("AutomaticReplySettings_mode_check");
    await expect(change(fresh, `mode = 'off', "switchedOnAt" = now()`)).rejects.toThrow("AutomaticReplySettings_mode_check");
    await change(fresh, `mode = 'off'`);
    await change(fresh, `mode = 'takes_order', "switchedOnAt" = now()`);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
