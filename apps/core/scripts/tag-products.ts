import type { CompanyId } from "@shared/identity";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { loadTaxonomy } from "@core/src/features/products/infrastructure/product-tagging/taxonomy";
import { listProductsToTag } from "@core/src/features/products/infrastructure/product-tagging/tagging-repository";
import { taggingEnabled } from "@core/src/features/products/tagging-composition";
import { log } from "@core/src/shared/infrastructure/logger";
import { systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

/** Publishes product_appearance_changed for every product of every company (hidden and inactive included) whose tagging is missing, stale or of another taxonomy version; the worker tags them. */
export async function tagProducts() {
  if (!taggingEnabled) throw new Error("Product tagging is disabled: configure the provider key");
  const taxonomyVersion = loadTaxonomy().version;
  const { provider, publishEvent } = applicationEventBus();
  await provider.start();
  try {
    let published = 0;
    // Company has FORCE RLS for core_app, so companies are found through their users (auth tables have no RLS).
    // Complete by invariant: only a company user creates products, so a company without users has nothing to tag.
    const users = await systemPrisma.user.findMany({ where: { companyId: { not: null }, deletedAt: null }, select: { companyId: true }, distinct: ["companyId"] });
    for (const { companyId: id } of users) {
      const companyId = id as CompanyId;
      await withTenantIsolation(companyId, async () => {
        const stale = await listProductsToTag(taxonomyVersion);
        if (!stale.success) throw new Error(stale.error.message);
        for (const productId of stale.data) {
          const result = await publishEvent("product_appearance_changed", { companyId, productId });
          if (!result.success) throw new Error(result.error.message);
          published++;
        }
      });
    }
    log.info({ event: "products_tag_batch_published", companies: users.length, published, taxonomyVersion }, "products_tag_batch_published");
    console.log(`Published product_appearance_changed for ${published} products (taxonomy ${taxonomyVersion})`);
  } finally {
    await provider.stop();
  }
}

try {
  await tagProducts();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await systemPrisma.$disconnect();
}
