import type pg from "pg";

/** The main warehouse and branch of a company created with SQL, as the administrative role; the branch takes the company's id. */
export async function insertMainPlaces(admin: pg.Client, companyId: string): Promise<void> {
  await admin.query(`INSERT INTO "Warehouse" (id, "companyId", name, "nameKey", "isMain") VALUES ($1, $1, 'Principal', 'principal', true)`, [companyId]);
  await admin.query(`INSERT INTO "Branch" (id, "companyId", name, "nameKey", "warehouseId", "isMain") VALUES ($1, $1, 'Principal', 'principal', $1, true)`, [companyId]);
}
