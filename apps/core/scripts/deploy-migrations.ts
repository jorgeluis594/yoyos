import { execFileSync } from "node:child_process";
import pg from "pg";

// Coolify's rolling updates start the new web and worker containers at the same time; both run this before starting.
// The advisory lock lets one of them create the role, migrate and provision while the other waits, then finds nothing left to do.
// The waiter polls with pg_try_advisory_lock: a blocking pg_advisory_lock is an open transaction, which CREATE INDEX CONCURRENTLY
// in a migration would wait for forever.
const migrationLock = 2_026_121_201;
const databaseUrl = process.env.MIGRATION_DATABASE_URL;
const appPassword = process.env.APP_DB_PASSWORD;
if (!databaseUrl || !appPassword) throw new Error("MIGRATION_DATABASE_URL and APP_DB_PASSWORD are required");
if (!process.env.CATALOG_BASE_URL?.startsWith("https://")) throw new Error("CATALOG_BASE_URL must be an https URL");

const psql = (file: string, ...variables: string[]) => execFileSync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1",
  "-v", `app_password=${appPassword}`, ...variables.flatMap((variable) => ["-v", variable]), "-f", file], { stdio: "inherit" });

const lock = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
await lock.connect();
try {
  while (!(await lock.query("SELECT pg_try_advisory_lock($1) AS locked", [migrationLock])).rows[0].locked) {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  psql("scripts/create-role.sql");
  execFileSync("pnpm", ["exec", "tsx", "scripts/migrate.ts"], { stdio: "inherit", env: { ...process.env, DATABASE_URL: databaseUrl } });
  psql("scripts/provision-role.sql", `dbname=${new URL(databaseUrl).pathname.slice(1)}`);
} finally {
  await lock.end();
}
