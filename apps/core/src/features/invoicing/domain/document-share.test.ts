import { describe, expect, test } from "vitest";
import { sendLineOf } from "@core/src/features/invoicing/domain/document-share";

describe("sendLineOf", () => {
  test("the send line disappears once handed over", () => {
    expect(sendLineOf({ handedOverAt: null }, "999")).toBe("to_send");
    expect(sendLineOf({ handedOverAt: new Date() }, "999")).toBeNull();
    expect(sendLineOf({ handedOverAt: new Date() }, null)).toBeNull();
  });

  test("without any number the line says so", () => {
    expect(sendLineOf({ handedOverAt: null }, null)).toBe("no_phone");
  });
});
