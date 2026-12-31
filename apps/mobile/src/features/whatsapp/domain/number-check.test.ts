import { decideNumberCheck } from "@mobile/features/whatsapp/domain/number-check";

test("a free number is kept and a connected one is unlinked, checked or not", () => {
  for (const checked of [false, true]) {
    expect(decideNumberCheck({ answer: "free", officialAllowed: true, checked })).toEqual({ kind: "keep" });
    for (const answer of ["connected_here", "connected_elsewhere"] as const) {
      expect(decideNumberCheck({ answer, officialAllowed: false, checked })).toEqual({ kind: "unlink", reason: answer });
    }
  }
});

test("a failed check stops the link only with the feature on", () => {
  expect(decideNumberCheck({ answer: "failed", officialAllowed: true, checked: false })).toEqual({ kind: "unlink", reason: "not_checked" });
  expect(decideNumberCheck({ answer: "failed", officialAllowed: false, checked: false })).toEqual({ kind: "keep" });
  expect(decideNumberCheck({ answer: "failed", officialAllowed: true, checked: true })).toEqual({ kind: "retry_later" });
});
