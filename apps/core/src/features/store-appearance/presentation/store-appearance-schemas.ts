import { z } from "zod";
import { storefrontThemeIds } from "@core/src/features/store-appearance/domain/private-store-themes";

// Server → buyer: visual data only, no identifiers or dates.
export const publicStoreAppearanceSchema = z.strictObject({
  // `z.httpUrl()` rejects IP and localhost hosts, which local storage endpoints use.
  logoUrl: z.url({ protocol: /^https?$/ }).nullable(),
  theme: z.enum(storefrontThemeIds),
});

export type PublicStoreAppearance = z.infer<typeof publicStoreAppearanceSchema>;
