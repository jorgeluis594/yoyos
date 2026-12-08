import type { StoreAppearance } from "@core/src/features/store-appearance/domain/store-appearance";
import { defaultStoreAppearance } from "@core/src/features/store-appearance/domain/store-appearance";
import type { PrivateStoreThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";

export type EditorDraft = Readonly<{ appearance: StoreAppearance; logoUrl: string | null }>;

/** What the loader read of the stored appearance; `failed` has no draft until a read succeeds. */
export type EditorSource =
  | Readonly<{ kind: "readable"; published: StoreAppearance; logoUrl: string | null; privateTheme: PrivateStoreThemeId | null }>
  | Readonly<{ kind: "unknown_theme"; privateTheme: PrivateStoreThemeId | null }>
  | Readonly<{ kind: "failed" }>;

export function sameAppearance(a: StoreAppearance, b: StoreAppearance): boolean {
  return a.logoImageId === b.logoImageId && a.theme === b.theme;
}

export const resetDraft: EditorDraft = { appearance: defaultStoreAppearance, logoUrl: null };

/** The published state the draft is compared against. An unknown stored theme shows what buyers see: Clásico without logo. */
export function baselineOf(source: EditorSource): EditorDraft | null {
  if (source.kind === "failed") return null;
  return source.kind === "readable" ? { appearance: source.published, logoUrl: source.logoUrl } : resetDraft;
}

/** Restablecer: with a private design only the logo goes, because the seller cannot choose a theme; else back to Clásico without logo. */
export function resetDraftOf(source: EditorSource): EditorDraft {
  if (source.kind !== "readable" || source.privateTheme === null) return resetDraft;
  return { appearance: { ...source.published, logoImageId: null }, logoUrl: null };
}
