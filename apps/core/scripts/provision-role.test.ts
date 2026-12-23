import { readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { expect, test } from "vitest";

test("provisions existing and future tables without exposing migration history or new functions", async () => {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  const appUrl = process.env.DATABASE_URL;
  if (!adminUrl || !appUrl) throw new Error("Run sh scripts/run-tests.sh integration");
  const database = `yoyos_permissions_${randomUUID().replaceAll("-", "")}`;
  const isolatedAdminUrl = new URL(adminUrl);
  isolatedAdminUrl.pathname = `/${database}`;
  const isolatedAppUrl = new URL(appUrl);
  isolatedAppUrl.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const isolated = new pg.Client({ connectionString: isolatedAdminUrl.toString() });
  const app = new pg.Client({ connectionString: isolatedAppUrl.toString() });
  const provision = () => execFileSync("psql", [isolatedAdminUrl.toString(), "-X", "-v", "ON_ERROR_STOP=1",
    "-v", "app_password=core_app_local", "-v", `dbname=${database}`, "-f", "scripts/provision-role.sql"],
  { stdio: "pipe" });

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    await isolated.connect();
    await isolated.query(`
      CREATE SCHEMA pgboss;
      CREATE TABLE public.existing (id integer);
      CREATE TABLE public._prisma_migrations (id integer);
      CREATE TABLE public."Courier" (id integer);
      CREATE TABLE public."DeliveryAgency" (id integer);
      INSERT INTO public."Courier" VALUES (1);
      INSERT INTO public."DeliveryAgency" VALUES (1);
    `);
    provision();
    await isolated.query(`
      BEGIN;
      CREATE TABLE public.future (company_id text, value integer);
      ALTER TABLE public.future ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.future FORCE ROW LEVEL SECURITY;
      CREATE POLICY company_isolation ON public.future
        USING (company_id = current_setting('app.company_id', true))
        WITH CHECK (company_id = current_setting('app.company_id', true));
      INSERT INTO public.future VALUES ('other-company', 99);
      CREATE FUNCTION public.private_function() RETURNS integer
        LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS 'SELECT 1';
      COMMIT;
    `);
    await app.connect();
    await app.query("INSERT INTO public.existing VALUES (1)");
    expect((await app.query("SELECT * FROM public.existing")).rows).toEqual([{ id: 1 }]);
    await app.query("SELECT set_config('app.company_id', 'my-company', false)");
    await app.query("INSERT INTO public.future VALUES ('my-company', 1)");
    await app.query("UPDATE public.future SET value = 2");
    expect((await app.query("SELECT * FROM public.future")).rows)
      .toEqual([{ company_id: "my-company", value: 2 }]);
    expect((await app.query("DELETE FROM public.future")).rowCount).toBe(1);
    await expect(app.query("INSERT INTO public.future VALUES ('other-company', 1)"))
      .rejects.toThrow(/row-level security/);
    await expect(app.query("TRUNCATE public.future")).rejects.toThrow(/permission denied/);
    await expect(app.query("SELECT * FROM public._prisma_migrations")).rejects.toThrow(/permission denied/);
    await expect(app.query("SELECT public.private_function()")).rejects.toThrow(/permission denied/);
    const expectReadOnlyCatalogs = async () => {
      for (const table of ["Courier", "DeliveryAgency"]) {
        expect((await app.query(`SELECT * FROM public."${table}"`)).rows).toEqual([{ id: 1 }]);
        for (const write of [`INSERT INTO public."${table}" VALUES (2)`, `UPDATE public."${table}" SET id = 2`, `DELETE FROM public."${table}"`])
          await expect(app.query(write)).rejects.toThrow(/permission denied/);
      }
    };
    await expectReadOnlyCatalogs();
    await isolated.query("GRANT EXECUTE ON FUNCTION public.private_function() TO core_app");
    provision();
    expect((await app.query("SELECT public.private_function() AS value")).rows).toEqual([{ value: 1 }]);
    await expectReadOnlyCatalogs();
    expect((await app.query("SELECT * FROM public.existing")).rows).toEqual([{ id: 1 }]);
    await expect(app.query("SELECT * FROM public._prisma_migrations")).rejects.toThrow(/permission denied/);
  } finally {
    await app.end();
    await isolated.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
});

test("lets core_app call pgcrypto after the grant migration or a new provisioning on an already provisioned database", async () => {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  const appUrl = process.env.DATABASE_URL;
  if (!adminUrl || !appUrl) throw new Error("Run sh scripts/run-tests.sh integration");
  const database = `yoyos_pgcrypto_${randomUUID().replaceAll("-", "")}`;
  const isolatedAdminUrl = new URL(adminUrl);
  isolatedAdminUrl.pathname = `/${database}`;
  const isolatedAppUrl = new URL(appUrl);
  isolatedAppUrl.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const isolated = new pg.Client({ connectionString: isolatedAdminUrl.toString() });
  const app = new pg.Client({ connectionString: isolatedAppUrl.toString() });
  const provision = () => execFileSync("psql", [isolatedAdminUrl.toString(), "-X", "-v", "ON_ERROR_STOP=1",
    "-v", "app_password=core_app_local", "-v", `dbname=${database}`, "-f", "scripts/provision-role.sql"],
  { stdio: "pipe" });
  const seal = () => app.query("SELECT pgp_sym_decrypt(pgp_sym_encrypt('Lucía', 'key'), 'key') AS name");
  const withoutGrant = async () => {
    await isolated.query("REVOKE EXECUTE ON FUNCTION pgp_sym_encrypt(text, text), pgp_sym_decrypt(bytea, text) FROM core_app");
    await expect(seal()).rejects.toThrow(/permission denied for function pgp_sym_/);
  };

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    await isolated.connect();
    await isolated.query("CREATE SCHEMA pgboss");
    provision();
    // The deployed order of an upgrade: the database is provisioned, then a migration creates pgcrypto.
    await isolated.query("CREATE EXTENSION pgcrypto");
    await app.connect();
    await expect(seal()).rejects.toThrow(/permission denied for function pgp_sym_/);
    const migrations = readdirSync("prisma/migrations").filter(name => name.endsWith("_grant_pgcrypto_to_app_role"));
    expect(migrations).toHaveLength(1);
    await isolated.query(readFileSync(`prisma/migrations/${migrations[0]}/migration.sql`, "utf8"));
    expect((await seal()).rows).toEqual([{ name: "Lucía" }]);
    await withoutGrant();
    provision();
    expect((await seal()).rows).toEqual([{ name: "Lucía" }]);
  } finally {
    await app.end();
    await isolated.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
});

test("provisioning again keeps the features table read-only", async () => {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  const appUrl = process.env.DATABASE_URL;
  if (!adminUrl || !appUrl) throw new Error("Run sh scripts/run-tests.sh integration");
  const database = `yoyos_features_${randomUUID().replaceAll("-", "")}`;
  const isolatedAdminUrl = new URL(adminUrl);
  isolatedAdminUrl.pathname = `/${database}`;
  const isolatedAppUrl = new URL(appUrl);
  isolatedAppUrl.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const isolated = new pg.Client({ connectionString: isolatedAdminUrl.toString() });
  const provision = () => execFileSync("psql", [isolatedAdminUrl.toString(), "-X", "-v", "ON_ERROR_STOP=1",
    "-v", "app_password=core_app_local", "-v", `dbname=${database}`, "-f", "scripts/provision-role.sql"],
  { stdio: "pipe" });

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    await isolated.connect();
    await isolated.query(`CREATE SCHEMA pgboss; CREATE TABLE public."BusinessFeature" (id integer); INSERT INTO public."BusinessFeature" VALUES (1);`);
    provision();
    provision();
    const reader = new pg.Client({ connectionString: isolatedAppUrl.toString() });
    await reader.connect();
    try {
      expect((await reader.query(`SELECT * FROM public."BusinessFeature"`)).rows).toEqual([{ id: 1 }]);
      for (const write of [`INSERT INTO public."BusinessFeature" VALUES (2)`, `UPDATE public."BusinessFeature" SET id = 2`, `DELETE FROM public."BusinessFeature"`])
        await expect(reader.query(write)).rejects.toThrow(/permission denied/);
    } finally { await reader.end(); }
  } finally {
    await isolated.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
});

test("the application role reads its invitations in a database provisioned before the migration, and after provisioning again", async () => {
  const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
  const appUrl = process.env.DATABASE_URL;
  if (!adminUrl || !appUrl) throw new Error("Run sh scripts/run-tests.sh integration");
  const database = `yoyos_invitations_${randomUUID().replaceAll("-", "")}`;
  const isolatedAdminUrl = new URL(adminUrl);
  isolatedAdminUrl.pathname = `/${database}`;
  const isolatedAppUrl = new URL(appUrl);
  isolatedAppUrl.pathname = `/${database}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  const isolated = new pg.Client({ connectionString: isolatedAdminUrl.toString() });
  const app = new pg.Client({ connectionString: isolatedAppUrl.toString() });
  const provision = () => execFileSync("psql", [isolatedAdminUrl.toString(), "-X", "-v", "ON_ERROR_STOP=1",
    "-v", "app_password=core_app_local", "-v", `dbname=${database}`, "-f", "scripts/provision-role.sql"],
  { stdio: "pipe" });
  const mine = async () => (await app.query("SELECT company_name, role FROM public.account_invitations('ana')")).rows;

  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    await isolated.connect();
    await isolated.query(`
      CREATE SCHEMA pgboss;
      CREATE TYPE "CompanyRole" AS ENUM ('admin', 'seller');
      CREATE TABLE public."Company" (id uuid PRIMARY KEY, name text NOT NULL);
      CREATE TABLE public."user" (id text PRIMARY KEY, email text NOT NULL, "emailVerified" boolean NOT NULL, "companyId" uuid, UNIQUE ("companyId", id));
    `);
    provision();
    const migrations = readdirSync("prisma/migrations").filter(name => name.endsWith("_add_team_invitations"));
    expect(migrations).toHaveLength(1);
    await isolated.query(readFileSync(`prisma/migrations/${migrations[0]}/migration.sql`, "utf8"));
    const companyId = randomUUID();
    await isolated.query(`
      INSERT INTO public."Company" VALUES ('${companyId}', 'Kira Store');
      INSERT INTO public."user" VALUES ('rosa', 'rosa@example.test', true, '${companyId}'), ('ana', ' Ana@Example.test', true, NULL);
      INSERT INTO public."TeamInvitation" VALUES ('${randomUUID()}', '${companyId}', 'ana@example.test', 'seller', 'rosa', now() + interval '1 day', now(), now());
    `);
    await app.connect();
    // Without a company in the context the table itself shows nothing: only the function reads across companies.
    expect((await app.query(`SELECT * FROM public."TeamInvitation"`)).rows).toEqual([]);
    expect(await mine()).toEqual([{ company_name: "Kira Store", role: "seller" }]);
    provision();
    expect(await mine()).toEqual([{ company_name: "Kira Store", role: "seller" }]);
  } finally {
    await app.end();
    await isolated.end();
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await admin.end();
  }
});
