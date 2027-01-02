import { z } from "zod";
import { parseDispatchDate } from "@shared/dispatch-date";
import type { DistrictCode } from "@shared/locations";
import { freeDeliveryTermsSchema } from "@shared/contracts/order-discounts";
import type { DeliveryRateId } from "@core/src/features/delivery-settings/domain/quotation";
import { takingPurposes, type TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { ReplyContent } from "@core/src/features/automatic-replies/domain/reply-content";
import { moneySchema, replyContentSchema, replyLineSchema, replyQuestionSchema, stillMissingSchema } from "@core/src/features/automatic-replies/infrastructure/reply-content-row";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import { takingData } from "@core/src/features/orders/reply-facts-composition";

const name = z.string().min(1);
const optionId = z.uuid().transform((value) => value as DeliveryOptionId);
const agencyId = z.uuid().transform((value) => value as DeliveryAgencyId);
const method = z.enum(["home", "agency", "store"]);
const day = z.string().transform((value, context) => {
  const parsed = parseDispatchDate(value);
  if (parsed.success) return parsed.data;
  context.addIssue({ code: "custom", message: "Invalid date" });
  return z.NEVER;
});

const delivery = z.strictObject({ method, cost: moneySchema.nullable(), paidAtDestination: z.boolean(),
  extraFee: z.strictObject({ name, amount: moneySchema, paidAtDestination: z.boolean() }).nullable() });

const paymentMethod = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("wallet"), provider: name, holder: name, phone: name }),
  z.strictObject({ kind: z.literal("transfer"), bank: name, holder: name, accountNumber: name, cci: name.nullable() }),
]);

const offer = z.strictObject({ optionId, agencyId: agencyId.nullable(), name, courier: name.nullable(), address: name.nullable(), total: moneySchema.nullable(),
  atDestination: z.strictObject({ amount: moneySchema.nullable(), unpricedDelivery: z.boolean() }) });

const destination = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("home"), address: name, district: name }),
  z.strictObject({ method: z.literal("agency"), name, address: name }),
  z.strictObject({ method: z.literal("store"), name, address: name, instructions: name.nullable() }),
]);

const districtCode = name.transform((value) => value as DistrictCode);

const quotedRow = z.strictObject({ optionId, agencyId: agencyId.nullable(), districtCode,
  rateId: z.uuid().transform((value) => value as DeliveryRateId), price: moneySchema.nullable(),
  freeDelivery: freeDeliveryTermsSchema.nullable() });

/** Validates the `content` of a message of a taking (a row with `purpose`) on write and on read. */
export const takingContentSchema: z.ZodType<TakingContent> = z.strictObject({
  language: z.enum(["es", "pt"]),
  products: z.array(replyLineSchema),
  stillMissing: stillMissingSchema,
  question: replyQuestionSchema.nullable(),
  missing: z.array(z.enum(takingData)),
  methods: z.array(method),
  subtotal: moneySchema.nullable(),
  discount: moneySchema.nullable(),
  delivery: delivery.nullable(),
  total: moneySchema.nullable(),
  paymentMethods: z.array(paymentMethod),
  list: z.strictObject({ offers: z.array(offer), widened: z.strictObject({ district: name, to: z.enum(["province", "department"]), name }).nullable(),
    districtCode: districtCode.optional() }).nullable(),
  destination: destination.nullable(),
  dispatch: z.strictObject({ day, arrival: day.nullable() }).nullable(),
  left: z.boolean().optional(),
  quoted: z.array(quotedRow).optional(),
});

/** Validates `BuyerReply.options` on write and on read. */
export const listOptionsSchema: z.ZodType<readonly ListOption[]> = z.array(z.strictObject({ optionId, agencyId: agencyId.nullable(), total: moneySchema.nullable() }));

export type StoredContent =
  | Readonly<{ purpose: null; content: ReplyContent }>
  | Readonly<{ purpose: TakingPurpose; content: TakingContent }>;

const purposeSchema = z.enum(takingPurposes);

/** `purpose` tells which of the two shapes `content` has: null when it is not the one it names. */
export function parseStoredContent(purpose: string | null, content: unknown): StoredContent | null {
  if (purpose === null) {
    const reply = replyContentSchema.safeParse(content);
    return reply.success ? { purpose: null, content: reply.data } : null;
  }
  const known = purposeSchema.safeParse(purpose);
  const taking = takingContentSchema.safeParse(content);
  return known.success && taking.success ? { purpose: known.data, content: taking.data } : null;
}
