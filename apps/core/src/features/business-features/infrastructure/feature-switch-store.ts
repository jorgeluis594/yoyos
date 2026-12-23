import pg from "pg";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { FeatureSwitchStore } from "@core/src/features/business-features/application/switch-feature";

const unavailable = { code: "PERSISTENCE_UNAVAILABLE", message: "Unable to reach the database" } as const;

/**
 * The features command's own adapter, opened with the administrator role of `MIGRATION_DATABASE_URL`. Never composed into the app.
 * That role is a superuser, so RLS does not filter it: every statement names the company.
 */
export function createFeatureSwitchStore(connectionString: string): FeatureSwitchStore {
  async function inTransaction<T>(companyId: string, work: (db: pg.Client) => Promise<T>) {
    const db = new pg.Client({ connectionString, connectionTimeoutMillis: 5_000 });
    try {
      await db.connect();
      await db.query("BEGIN");
      const result = await work(db);
      await db.query("COMMIT");
      return ok(result);
    } catch (cause) {
      log.error({ event: "unable_to_switch_business_feature", companyId, err: cause }, "unable_to_switch_business_feature");
      return err(unavailable);
    } finally {
      // Closing an open transaction rolls it back.
      await db.end().catch(() => undefined);
    }
  }
  const companyName = async (db: pg.Client, companyId: string) =>
    (await db.query<{ name: string }>(`SELECT name FROM "Company" WHERE id = $1 FOR KEY SHARE`, [companyId])).rows[0]?.name;

  return {
    findCompany: (companyId) => inTransaction(companyId, async (db) => {
      const name = await companyName(db, companyId);
      if (name === undefined) return null;
      const rows = (await db.query<{ feature: string }>(`SELECT feature FROM "BusinessFeature" WHERE "companyId" = $1`, [companyId])).rows;
      return { name, features: rows.map((row) => row.feature) };
    }),
    setFeature: (companyId, feature, on) => inTransaction(companyId, async (db) => {
      const name = await companyName(db, companyId);
      if (name === undefined) return null;
      const changed = on
        ? await db.query(`INSERT INTO "BusinessFeature" ("companyId", feature) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [companyId, feature])
        : await db.query(`DELETE FROM "BusinessFeature" WHERE "companyId" = $1 AND feature = $2`, [companyId, feature]);
      // A row written or removed means it was the other way before.
      const rowChanged = (changed.rowCount ?? 0) > 0;
      return { companyName: name, before: rowChanged ? !on : on };
    }),
  };
}
