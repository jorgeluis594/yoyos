import { z } from "zod";
import { storefrontContentLimits } from "@core/src/features/catalog/domain/storefront-content";

// Server → buyer: what the storefront shows, without the hero's image id or the sections switch (a server decision).
export const publicStorefrontContentSchema = z.strictObject({
  announcement: z.string().min(1).max(storefrontContentLimits.announcementLength * 2).nullable(),
  // `z.url` accepts the local storage endpoints that `z.httpUrl` rejects.
  hero: z.strictObject({ url: z.url({ protocol: /^https?$/ }), alt: z.string().min(1) }).nullable(),
  chatPhone: z.string().regex(/^[0-9]{8,15}$/).nullable(),
});
export type PublicStorefrontContent = z.infer<typeof publicStorefrontContentSchema>;
