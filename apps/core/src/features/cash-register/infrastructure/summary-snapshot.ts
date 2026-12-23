import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { currencies } from "@shared/money";
import type { ClosedShift } from "@core/src/features/cash-register/domain/register-shift";
import type { ShiftSummary } from "@core/src/features/cash-register/domain/shift-summary";

const money = z.strictObject({ amount: z.number(), currency: z.enum(currencies) });
const date = z.iso.datetime().transform((text) => new Date(text));

const summary = z.strictObject({
  salesCount: z.number().int().nonnegative(),
  soldAmount: money,
  byMethod: z.array(z.strictObject({ paymentMethodId: z.uuid().nullable(), name: z.string().nullable(), kind: z.enum(["digital_wallet", "bank_transfer", "cash", "card"]), amount: money })),
  cash: z.strictObject({ opening: money, received: money, expenses: money, expected: money }),
  expenses: z.array(z.strictObject({ id: z.uuid(), amount: money, motive: z.string(), recordedByName: z.string(), recordedAt: date,
    voided: z.strictObject({ byName: z.string(), at: date }).nullable() })),
  bySeller: z.array(z.strictObject({ userId: z.string().min(1), name: z.string(), salesCount: z.number().int().positive(), amount: money })),
});

/** The stored `summary` of a closed shift. A row that does not match it is invalid stored data. */
export const summarySnapshotSchema = z.strictObject({ version: z.literal(1), openedByName: z.string(), closedByName: z.string(), summary })
  .transform(({ openedByName, closedByName, summary }) => ({ openedByName, closedByName, summary: summary as unknown as ShiftSummary }));

/** Dates travel as ISO text, which is what `JSON.stringify` writes. */
export const snapshotOf = ({ openedByName, closedByName, summary }: ClosedShift): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify({ version: 1, openedByName, closedByName, summary })) as Prisma.InputJsonValue;
