import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import pg from "pg";
import { expect, test } from "vitest";

const migrations = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const connectionsMigration = migrations.findIndex((name) => name.endsWith("_add_social_account_connections"));

function migrate(url: string, names: readonly string[]) {
  execFileSync("psql", [url, "-q", "-v", "ON_ERROR_STOP=1", ...names.flatMap((migration) => ["-f", `prisma/migrations/${migration}/migration.sql`])], { stdio: "pipe" });
}

test("the migration turns the minutes of existing publications into seconds", async () => {
  expect(connectionsMigration).toBeGreaterThan(0);
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("Migration tests require administrative test credentials");
  const name = `social_duration_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const db = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    await db.connect();
    migrate(url.toString(), migrations.slice(0, connectionsMigration));
    const companyId = randomUUID();
    const [live, longLive, video] = [randomUUID(), randomUUID(), randomUUID()];
    await db.query(`INSERT INTO "Company" (id, name, country) VALUES ($1, 'Store', 'PE')`, [companyId]);
    for (const [id, contentType, minutes] of [[live, "live", 90], [longLive, "live", 1440], [video, "video", null]] as const) {
      await db.query(`INSERT INTO "SocialPublication" (id, "companyId", channel, "contentType", "startedAt", "durationMinutes", "updatedAt") VALUES ($1, $2, 'tiktok', $3, now(), $4, now())`, [id, companyId, contentType, minutes]);
    }

    migrate(url.toString(), migrations.slice(connectionsMigration));

    const rows = (await db.query(`SELECT id, "durationSeconds", "externalId" FROM "SocialPublication"`)).rows;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(live)).toMatchObject({ durationSeconds: 5400, externalId: null });
    expect(byId.get(longLive)).toMatchObject({ durationSeconds: 86_400 });
    expect(byId.get(video)).toMatchObject({ durationSeconds: null });
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
