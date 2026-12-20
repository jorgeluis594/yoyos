import type { AppError, Result } from "@shared/result";
import type { Category, CategoryId, CategoryName, NormalizedCategoryName } from "@core/src/features/products/domain/category";
import type { ProductAccess } from "@core/src/features/products/application/repository";

export const access: ProductAccess = { companyId: "11111111-1111-4111-8111-111111111111" as ProductAccess["companyId"], userId: "00000000-0000-4000-8000-0000000000b1" as ProductAccess["userId"] };

export type StoredCategory = Category & Readonly<{ normalizedName: NormalizedCategoryName }>;

export const stored = (id: string, name: string, normalizedName: string): StoredCategory => ({ id: id as CategoryId, name: name as CategoryName, normalizedName: normalizedName as NormalizedCategoryName });

/** The transaction of the fakes simply runs the work. */
export const transaction = <T, E extends AppError>(_companyId: unknown, work: () => Promise<Result<T, E>>) => work();

