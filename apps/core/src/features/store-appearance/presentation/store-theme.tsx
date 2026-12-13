import { useId, useMemo, type ReactNode } from "react";
import { defaultStoreTheme } from "@shared/store-themes";
import { storefrontThemes } from "@core/src/features/store-appearance/domain/private-store-themes";
import type { PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";
import { storeThemeCss } from "@core/src/features/store-appearance/presentation/store-theme-style";
import "@core/src/features/store-appearance/presentation/store-theme-fonts.css";
import "@core/src/features/store-appearance/presentation/store-theme.css";

type StoreThemeProps = Readonly<{ appearance: Pick<PublicStoreAppearance, "theme"> | null; children: ReactNode; surface?: "catalog" }>;

/**
 * Paints a buyer subtree (the checkout and the catalog) with one fixed theme; a company without appearance gets Clásico.
 * The `catalog` surface keeps the sizes of its controls (see store-theme.css). The mode is fixed by the theme: only Noche adds `.dark`, so `dark:` variants of shared components match inside it alone.
 */
export function StoreTheme({ appearance, surface, children }: StoreThemeProps) {
  // Scoped per instance so two themes on one page never paint each other's subtree.
  const scope = useId();
  const id = appearance?.theme ?? defaultStoreTheme;
  const dark = storefrontThemes[id].mode === "dark";
  // Buyer pages rerender on every keystroke, cart change and «Ver más»; the CSS only depends on the theme and the scope.
  const css = useMemo(() => storeThemeCss(id, scope), [id, scope]);
  return <>
    <style dangerouslySetInnerHTML={{ __html: css }} />
    <div data-store-theme={scope} data-store-theme-id={id} className={dark ? "dark min-h-screen" : "min-h-screen"} data-store-surface={surface}>{children}</div>
  </>;
}
