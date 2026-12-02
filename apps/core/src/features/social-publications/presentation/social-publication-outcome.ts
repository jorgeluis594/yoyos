import type { z } from "zod";
import type { socialPublicationActionErrorSchema } from "@core/src/features/social-publications/presentation/schemas";

export type SocialPublicationFlow = "create" | "edit" | "delete";
export type SocialPublicationActionError = z.infer<typeof socialPublicationActionErrorSchema>;

/** What `lostResponse` found: the request never left, or it left and the answer never arrived. */
export type LostAnswer = Readonly<{ lost: "offline" | "in-doubt" }>;

/** Where a notice shows: above the actions, under **Hora**, or under **Eliminar publicación**. */
export type NoticeTarget = "form" | "start" | "delete";
export type NoticeLink =
  | Readonly<{ kind: "view-publication"; publicationId: string; labelKey: "outcome.viewPublication" }>
  | Readonly<{ kind: "list"; labelKey: "outcome.backToList" }>;

/** `messageKey` and `labelKey` are under `socialPublications.`. */
export type SocialPublicationOutcome =
  | Readonly<{ kind: "notice"; messageKey: string; target: NoticeTarget; link?: NoticeLink }>
  | Readonly<{ kind: "already-deleted" }>;

const notice = (messageKey: string, target: NoticeTarget, link?: NoticeLink): SocialPublicationOutcome => ({ kind: "notice", messageKey, target, ...(link ? { link } : {}) });

/**
 * One place for every answer a write can get, so the form says the same thing whichever route sent it. A failed commit can leave
 * the row saved, so «in doubt» is never shown as a failure of the save itself.
 */
export function outcomeOf(flow: SocialPublicationFlow, answer: SocialPublicationActionError | LostAnswer): SocialPublicationOutcome {
  const target: NoticeTarget = flow === "delete" ? "delete" : "form";
  if ("lost" in answer) {
    if (flow === "delete") return notice("outcome.deleteFailed", target);
    if (answer.lost === "offline") return notice("outcome.notSent", target);
    return notice(flow === "create" ? "outcome.createInDoubt" : "outcome.editInDoubt", target);
  }
  if (answer.code === "PERSISTENCE_UNAVAILABLE") {
    return notice(flow === "delete" ? "outcome.deleteFailed" : flow === "create" ? "outcome.createInDoubt" : "outcome.editInDoubt", target);
  }
  if (answer.code === "INVALID_SOCIAL_PUBLICATION" && answer.issue === "FUTURE_START" && flow !== "delete") return notice("form.futureStart", "start");
  if (answer.code === "SOCIAL_PUBLICATION_ALREADY_EXISTS" && flow === "create") {
    return notice("outcome.alreadyExists", target, answer.publicationId ? { kind: "view-publication", publicationId: answer.publicationId, labelKey: "outcome.viewPublication" } : undefined);
  }
  if (answer.code === "SOCIAL_PUBLICATION_NOT_FOUND") {
    if (flow === "delete") return { kind: "already-deleted" };
    if (flow === "edit") return notice("outcome.notFound", target, { kind: "list", labelKey: "outcome.backToList" });
  }
  return notice("outcome.reload", target);
}
