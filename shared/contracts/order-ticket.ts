import { z } from "zod";

/** `GET /api/orders/:id/ticket`: the ticket of an in-store sale, with the PDF in base64. */
export const orderTicketResponseSchema = z.object({ fileName: z.string().min(1), pdf: z.string().min(1) });
export type OrderTicketResponse = z.infer<typeof orderTicketResponseSchema>;
