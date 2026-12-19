import type { UserId } from "@shared/identity";

/** The acting user of product writes in tests that only need one; suites that read who acted create their own user. */
export const testSellerId = "00000000-0000-4000-8000-0000000000b1" as UserId;
