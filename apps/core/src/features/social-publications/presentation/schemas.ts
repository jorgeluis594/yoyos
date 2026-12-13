import { z } from "zod";
import { socialChannels, socialContentTypes, socialPublicationLimits } from "@shared/social-publications";

const countSchema = z.number().int().min(0).max(socialPublicationLimits.maxCount).nullable();

/** Requests are strict: an unknown field is a malformed body. */
export const socialPublicationWriteSchema = z.strictObject({
  channel: z.enum(socialChannels),
  contentType: z.enum(socialContentTypes),
  startedOn: z.iso.date(), // store-local calendar day
  startedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), // store-local minute, 24 h
  durationMinutes: z.number().int().nullable(),
  viewCount: countSchema,
  saveCount: countSchema,
  shareCount: countSchema,
  productIds: z.array(z.uuid()).max(socialPublicationLimits.maxProducts),
});
export const recordSocialPublicationRequestSchema = socialPublicationWriteSchema.extend({ id: z.uuid() });
export const editSocialPublicationRequestSchema = socialPublicationWriteSchema;

/** Responses are non-strict, so a later optional field does not break a shipped client. */
const shownProductSchema = z.object({ id: z.uuid(), name: z.string() });
const publicationBaseSchema = z.object({
  id: z.uuid(),
  channel: z.enum(socialChannels),
  contentType: z.enum(socialContentTypes),
  startedAt: z.iso.datetime(),
  startedOn: z.iso.date(),
  startedTime: z.string(),
  durationMinutes: z.number().int().nullable(),
  viewCount: countSchema,
  saveCount: countSchema,
  shareCount: countSchema,
});
export const socialPublicationDetailSchema = publicationBaseSchema.extend({ products: z.array(shownProductSchema), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() });
export const socialPublicationListItemSchema = publicationBaseSchema.extend({ shownProducts: z.object({ count: z.number().int().nonnegative(), firstNames: z.array(z.string()).max(2) }) });
export const socialPublicationListSchema = z.object({
  items: z.array(socialPublicationListItemSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  today: z.iso.date(),
});
/** The new form's defaults: core's clock in the store's zone, and the id the create will use. */
export const newSocialPublicationSchema = z.object({ id: z.uuid(), now: z.object({ day: z.iso.date(), time: z.string() }) });

/** Wire types: suffixed so they never share a name with the domain read models (`SocialPublicationDetail`, `SocialPublicationSummary`). */
export type SocialPublicationDetailWire = z.infer<typeof socialPublicationDetailSchema>;
export type SocialPublicationListItemWire = z.infer<typeof socialPublicationListItemSchema>;
export type SocialPublicationListWire = z.infer<typeof socialPublicationListSchema>;
export type NewSocialPublicationWire = z.infer<typeof newSocialPublicationSchema>;
export type SocialPublicationWriteRequest = z.infer<typeof socialPublicationWriteSchema>;

export const socialPublicationErrorCodes = ["INVALID_SOCIAL_PUBLICATION", "SOCIAL_PUBLICATION_ALREADY_EXISTS", "SOCIAL_PUBLICATION_NOT_FOUND", "PRODUCT_NOT_FOUND", "ID_CONFLICT", "PERSISTENCE_UNAVAILABLE"] as const;
export const socialPublicationActionErrorSchema = z.object({ code: z.enum(socialPublicationErrorCodes), issue: z.string().optional(), field: z.string().optional(), publicationId: z.uuid().optional() });
