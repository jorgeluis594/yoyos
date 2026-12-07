import type { CssValue, HexColor, StoreColorToken } from "@shared/store-themes";

/** Hex and CSS values are written in the theme files only; they never come from seller data. */
const hex = (value: string) => value as HexColor;
const css = (value: string) => value as CssValue;

/**
 * The colors of `rosa` and nothing else, so a palette change lands as a change of this file alone.
 * They are option B of the product draft, approved by the founder on 2026-12-07 (magenta button with white text); every token
 * meets the contrast floors of `store-themes.test.ts`, which compares tokens and never literal values.
 */
export const rosaColors: Readonly<Record<StoreColorToken, HexColor>> = {
  background: hex("#FFD6F4"),
  foreground: hex("#3A3A49"),
  "card-foreground": hex("#3A3A49"),
  "popover-foreground": hex("#3A3A49"),
  "secondary-foreground": hex("#3A3A49"),
  heading: hex("#3A3A49"),
  card: hex("#FFFFFF"),
  popover: hex("#FFFFFF"),
  muted: hex("#FCEBF4"),
  secondary: hex("#FCEBF4"),
  "muted-foreground": hex("#626272"),
  label: hex("#3A3A49"),
  placeholder: hex("#626272"),
  "input-surface": hex("#FFFFFF"),
  input: hex("#CA589C"),
  control: hex("#CA589C"),
  selected: hex("#CA589C"),
  "selected-surface": hex("#FCEBF4"),
  border: hex("#F2CFE5"),
  primary: hex("#BE4D91"),
  "primary-foreground": hex("#FFFFFF"),
  "primary-hover": hex("#B24287"),
  "primary-pressed": hex("#A6377C"),
  accent: hex("#FCEBF4"),
  "accent-foreground": hex("#3A3A49"),
  "accent-strong": hex("#A9397E"),
  link: hex("#A9397E"),
  ring: hex("#CA589C"),
  free: hex("#196243"),
  price: hex("#3A3A49"),
  "thumbnail-surface": hex("#FCEBF4"),
  destructive: hex("#B33332"),
  "destructive-foreground": hex("#FFFFFF"),
  "destructive-hover": hex("#9C2928"),
  "destructive-pressed": hex("#842221"),
  success: hex("#246447"),
  "success-surface": hex("#E8F1EB"),
  warning: hex("#805600"),
  "warning-surface": hex("#FAF0D5"),
  error: hex("#B33332"),
  "error-surface": hex("#FBECE9"),
  info: hex("#315F82"),
  "info-surface": hex("#EAF0F6"),
};

export const rosaBackgroundImage: Readonly<{ css: CssValue; stops: readonly HexColor[] }> = {
  css: css("linear-gradient(170deg, #FFD6F4 0%, #FCEBF4 100%)"),
  stops: [hex("#FFD6F4"), hex("#FCEBF4")],
};
