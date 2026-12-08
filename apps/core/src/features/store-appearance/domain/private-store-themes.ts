import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { storeThemeIds, storeThemes, type StoreThemeDefinition, type StoreThemeId } from "@shared/store-themes";
import { rosa } from "@core/src/features/store-appearance/domain/private-themes/rosa";

/** Designs a seller cannot choose: an operator assigns them to one store (docs/drafts/paquete-diamond-tema-privado-con-layouts-technical.md). */
export const privateStoreThemeIds = ["rosa"] as const;
export type PrivateStoreThemeId = (typeof privateStoreThemeIds)[number];
/** What a buyer can see rendered: the public themes plus the private ones. `StoreThemeId` keeps meaning «a theme a seller can choose». */
export type StorefrontThemeId = StoreThemeId | PrivateStoreThemeId;
export const storefrontThemeIds = [...storeThemeIds, ...privateStoreThemeIds] as const;

export const privateStoreThemes: Readonly<Record<PrivateStoreThemeId, StoreThemeDefinition<PrivateStoreThemeId>>> = { rosa };

/** Every buyer-side lookup (theme CSS, layouts, preview label) goes through this registry. */
export const storefrontThemes: Readonly<Record<StorefrontThemeId, StoreThemeDefinition<StorefrontThemeId>>> = { ...storeThemes, ...privateStoreThemes };

export function isPrivateStoreTheme(id: StorefrontThemeId): id is PrivateStoreThemeId {
  return (privateStoreThemeIds as readonly string[]).includes(id);
}

export function parsePrivateStoreThemeId(value: unknown): Result<PrivateStoreThemeId, Readonly<{ code: "UNKNOWN_PRIVATE_THEME"; message: string }>> {
  return typeof value === "string" && (privateStoreThemeIds as readonly string[]).includes(value)
    ? ok(value as PrivateStoreThemeId)
    : err({ code: "UNKNOWN_PRIVATE_THEME", message: "Unknown private store theme" });
}
