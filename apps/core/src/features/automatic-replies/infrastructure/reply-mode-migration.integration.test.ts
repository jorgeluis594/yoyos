import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const modeMigration = migrations.findIndex((name) => name.endsWith("_add_reply_mode"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

test("a business with the replies on migrates to «Atiende solo», and one without them to «Apagado»", async () => {
  expect(modeMigration).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `reply_mode_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    migrate(url.toString(), migrations.slice(0, modeMigration));
    const [on, off] = [randomUUID(), randomUUID()];
    for (const companyId of [on, off]) await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    await db.query(`INSERT INTO "AutomaticReplySettings" ("companyId", "switchedOnAt", "updatedAt") VALUES ($1, now(), now()), ($2, NULL, now())`, [on, off]);

    migrate(url.toString(), migrations.slice(modeMigration, modeMigration + 1));

    const mode = async (companyId: string) => (await db.query(`SELECT mode, keyword FROM "AutomaticReplySettings" WHERE "companyId" = $1`, [companyId])).rows[0];
    expect(await mode(on)).toEqual({ mode: "attends", keyword: null });
    expect(await mode(off)).toEqual({ mode: "off", keyword: null });
    await expect(db.query(`UPDATE "AutomaticReplySettings" SET mode = 'takes_order' WHERE "companyId" = $1`, [off])).rejects.toThrow("AutomaticReplySettings_mode_check");
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
