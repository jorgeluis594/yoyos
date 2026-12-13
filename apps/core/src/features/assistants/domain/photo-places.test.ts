import { describe, expect, test } from "vitest";
import { orderPhotos, placeLabel } from "@core/src/features/assistants/domain/photo-places";

describe("photo places", () => {
  test("labels the first general photo as the principal one and the next ones by position", () => {
    expect(placeLabel({ kind: "general", position: 0 })).toBe("1.ª foto general (principal)");
    expect(placeLabel({ kind: "general", position: 1 })).toBe("2.ª foto general");
    expect(placeLabel({ kind: "general", position: 2 })).toBe("3.ª foto general");
  });

  test("orders general photos by position", () => {
    const photos = [{ id: "c", placement: { kind: "general" as const, position: 2 } }, { id: "a", placement: { kind: "general" as const, position: 0 } }];
    expect(orderPhotos(photos).map(({ id }) => id)).toEqual(["a", "c"]);
  });
});
