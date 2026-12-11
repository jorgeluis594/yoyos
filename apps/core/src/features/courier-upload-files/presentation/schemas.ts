import { z } from "zod";

/** Initial value, adjustable. Separate from the label limit: each limit protects its own operation. */
export const courierUploadMaxOrders = 200;

export const createCourierUploadFileRequestSchema = z.strictObject({
  format: z.string().min(1).max(40),
  orderIds: z.array(z.uuid()).min(1).max(courierUploadMaxOrders)
    .refine((ids) => new Set(ids).size === ids.length, "Duplicate order ids"),
});

export type CreateCourierUploadFileRequest = z.infer<typeof createCourierUploadFileRequestSchema>;
