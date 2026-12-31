/** The stored shapes of what a reply keeps of a message, and the lists a team notice may name; `automatic-replies` reads and writes them. Apart from `composition`, which its repositories cannot import without a cycle. */
export { replyReadingSchema, unavailableChoiceSchema } from "@core/src/features/orders/domain/reply-facts";
export { handoverRefusals, takingData } from "@core/src/features/orders/domain/team-notice";
export { noticeDocumentKinds, notIssuedReasons } from "@core/src/features/orders/domain/team-notice";
