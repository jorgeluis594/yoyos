import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";
import { prisma } from "@core/src/shared/infrastructure/persistance";

/** Test helper: tags a product as the tagging job would. Writes directly through Prisma, so call it inside withTenantIsolation. `tags` are category ids, then value ids; the first is the chosen category. */
export async function seedProductTags(productId: string, tags: readonly Readonly<{ id: string; kind: "category" | "value" }>[]): Promise<void> {
  const category = tags.find(({ kind }) => kind === "category");
  await prisma.productTagging.upsert({
    where: { companyId_productId: { companyId: (await currentCompany()), productId } },
    create: { productId, taxonomyVersion: "test", outcome: category ? "tagged" : "other", categoryId: category?.id ?? null, sourceHash: "test", taggedAt: new Date() },
    update: {},
  });
  if (tags.length) await prisma.productTag.createMany({ data: tags.map(({ id, kind }) => ({ productId, taxonomyId: id as TaxonomyId, kind })) });
}

export const category = (id: string) => ({ id, kind: "category" as const });
export const value = (id: string) => ({ id, kind: "value" as const });

async function currentCompany(): Promise<string> {
  const [{ companyId }] = await prisma.$queryRaw<{ companyId: string }[]>`SELECT NULLIF(current_setting('app.company_id', true), '')::uuid AS "companyId"`;
  return companyId;
}
