import type { TFunction } from "i18next";

/**
 * The feature picks keys under `socialPublications.` by value (network, format, metric, outcome), which the typed `t` cannot follow.
 * The keys are all in `app/locales.ts` and every one is read by a presentation test, in Spanish and Portuguese where it matters.
 */
export type Say = (key: string, options?: Readonly<Record<string, string | number>> & Readonly<{ defaultValue?: string }>) => string;

export const sayWith = (t: TFunction): Say => (key, options) => String(t(key as never, options as never));
