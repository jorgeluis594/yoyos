/** The stored shapes of what a reply keeps of a message; `automatic-replies` reads and writes them. Apart from `composition`, which its repositories cannot import without a cycle. */
export { replyReadingSchema, unavailableChoiceSchema } from "@core/src/features/orders/domain/reply-facts";
