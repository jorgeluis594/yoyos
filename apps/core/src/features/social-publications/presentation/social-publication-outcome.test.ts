import { describe, expect, test } from "vitest";
import { outcomeOf } from "@core/src/features/social-publications/presentation/social-publication-outcome";

const publicationId = "00000000-0000-4000-8000-000000000001";

describe("social publication outcome", () => {
  test("maps a lost answer before sending to the connection message", () => {
    expect(outcomeOf("create", { lost: "offline" })).toEqual({ kind: "notice", messageKey: "outcome.notSent", target: "form" });
    expect(outcomeOf("edit", { lost: "offline" })).toEqual({ kind: "notice", messageKey: "outcome.notSent", target: "form" });
  });

  test("maps a lost create answer to No sabemos si se registró", () => {
    expect(outcomeOf("create", { lost: "in-doubt" })).toEqual({ kind: "notice", messageKey: "outcome.createInDoubt", target: "form" });
  });

  test("maps a lost edit answer to No sabemos si se guardó and a lost delete to No se pudo eliminar", () => {
    expect(outcomeOf("edit", { lost: "in-doubt" })).toEqual({ kind: "notice", messageKey: "outcome.editInDoubt", target: "form" });
    expect(outcomeOf("delete", { lost: "in-doubt" })).toEqual({ kind: "notice", messageKey: "outcome.deleteFailed", target: "delete" });
    expect(outcomeOf("delete", { lost: "offline" })).toEqual({ kind: "notice", messageKey: "outcome.deleteFailed", target: "delete" });
  });

  test("maps already exists to Esta publicación ya se registró with Ver publicación", () => {
    expect(outcomeOf("create", { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId })).toEqual({
      kind: "notice", messageKey: "outcome.alreadyExists", target: "form", link: { kind: "view-publication", publicationId, labelKey: "outcome.viewPublication" },
    });
  });

  test("maps a future start to the message under the time field", () => {
    for (const flow of ["create", "edit"] as const) {
      expect(outcomeOf(flow, { code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START", field: "startedAt" })).toEqual({ kind: "notice", messageKey: "form.futureStart", target: "start" });
    }
  });

  test("maps not found on an edit to Esta publicación ya no existe with Volver a publicaciones", () => {
    expect(outcomeOf("edit", { code: "SOCIAL_PUBLICATION_NOT_FOUND" })).toEqual({
      kind: "notice", messageKey: "outcome.notFound", target: "form", link: { kind: "list", labelKey: "outcome.backToList" },
    });
  });

  test("maps not found on a delete to an already deleted redirect", () => {
    expect(outcomeOf("delete", { code: "SOCIAL_PUBLICATION_NOT_FOUND" })).toEqual({ kind: "already-deleted" });
  });

  test("maps persistence unavailable on a create to No sabemos si se registró and on a delete to No se pudo eliminar", () => {
    expect(outcomeOf("create", { code: "PERSISTENCE_UNAVAILABLE" })).toEqual({ kind: "notice", messageKey: "outcome.createInDoubt", target: "form" });
    expect(outcomeOf("edit", { code: "PERSISTENCE_UNAVAILABLE" })).toEqual({ kind: "notice", messageKey: "outcome.editInDoubt", target: "form" });
    expect(outcomeOf("delete", { code: "PERSISTENCE_UNAVAILABLE" })).toEqual({ kind: "notice", messageKey: "outcome.deleteFailed", target: "delete" });
  });

  test("maps any other rejection to the reload message", () => {
    for (const flow of ["create", "edit", "delete"] as const) {
      const target = flow === "delete" ? "delete" : "form";
      for (const answer of [{ code: "PRODUCT_NOT_FOUND" }, { code: "ID_CONFLICT" }, { code: "INVALID_SOCIAL_PUBLICATION", issue: "DURATION_ON_VIDEO" }] as const) {
        expect(outcomeOf(flow, answer)).toEqual({ kind: "notice", messageKey: "outcome.reload", target });
      }
    }
  });

  test("does not offer the saved publication when the answer carries no id", () => {
    expect(outcomeOf("create", { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS" })).toEqual({ kind: "notice", messageKey: "outcome.alreadyExists", target: "form" });
  });
});
