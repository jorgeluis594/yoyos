import { z } from "zod";
import { chargeRefusalSchema } from "@shared/contracts/in-store-sales";

/** The web page routes wrap a refusal in `error`; the bodies themselves are in `shared/contracts/in-store-sales.ts`. */
export const chargeErrorSchema = z.object({ error: chargeRefusalSchema });
