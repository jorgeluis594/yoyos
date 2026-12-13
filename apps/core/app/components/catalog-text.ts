import { useMemo } from "react";
import { useTranslation } from "react-i18next";

/**
 * The catalog has no locale yet (the brand host has none), so its texts are Spanish whatever the request language is.
 * The app-wide provider follows the request language; this hook pins `es` on the same instance. When the catalog gets a locale, only this hook changes.
 */
export function useCatalogText() {
  const { i18n } = useTranslation();
  return useMemo(() => i18n.getFixedT("es"), [i18n]);
}
