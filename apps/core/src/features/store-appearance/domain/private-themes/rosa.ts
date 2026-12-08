import { storeThemes, type CssValue, type StoreThemeDefinition } from "@shared/store-themes";
import { rosaBackgroundImage, rosaColors } from "@core/src/features/store-appearance/domain/private-themes/rosa-palette";

const css = (value: string) => value as CssValue;
const { style: suaveStyle, logo, thumbnail } = storeThemes.suave;

/**
 * Diamond's design: the structure of Suave (Outfit, light, soft shadows) with frameless cards, pill buttons and the price at weight 600.
 * Its colors live in `rosa-palette.ts`. The `name` is internal: a private theme's label is never shown to a seller, it comes from i18n.
 */
export const rosa: StoreThemeDefinition<"rosa"> = {
  id: "rosa", name: "Rosa", mode: "light",
  colors: rosaColors,
  backgroundImage: rosaBackgroundImage,
  fonts: { body: "outfit", heading: "outfit", productName: "outfit", button: "outfit" },
  style: {
    ...suaveStyle,
    "card-border": css("none"),
    "card-border-top": css("none"),
    "radius-button": css("999px"),
    "weight-price": css("600"),
  },
  logo,
  // Suave's pill radius is for round photos; a cart row stretches the thumbnail, so Rosa keeps it a square with a card radius.
  thumbnail: { ...thumbnail, radius: css("12px"), align: css("flex-start") },
};
