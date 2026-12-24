import { getCompanyId, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { mainBranchName, type BranchId } from "@core/src/features/branches/domain/branch";
import { findMainBranch, insertMainBranch } from "@core/src/features/branches/infrastructure/branch-repository";
import { createProductsMainWarehouse } from "@core/src/features/products/main-warehouse-composition";

/**
 * Gives the company of the context its main warehouse and branch, as the `company_created` job does, and returns the branch id;
 * running it twice changes nothing. The branch takes the company's id, so a test can name it without reading it back.
 * Call it inside withTenantIsolation.
 */
export async function seedMainPlaces(): Promise<BranchId> {
  const found = await findMainBranch();
  if (!found.success) throw new Error("Unable to read the main branch");
  if (found.data) return found.data.id;
  const id = getCompanyId() as string as BranchId;
  await withinTransaction(async () => {
    const warehouse = await createProductsMainWarehouse();
    if (!warehouse.success) throw new Error("Unable to seed the main warehouse");
    const branch = await insertMainBranch({ id, name: mainBranchName, warehouseId: warehouse.data });
    if (!branch.success) throw new Error("Unable to seed the main branch");
    return branch;
  });
  return id;
}
