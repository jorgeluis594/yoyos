import { describe, expect, test } from "vitest";
import { isOverHeroBudget, parseContentCommand } from "@core/src/features/catalog/presentation/storefront-content-command";

const company = "6f1c5a7e-3b2d-4e8a-9c10-1a2b3c4d5e6f";
const image = "00000000-0000-4000-8000-000000000001";

describe("parseContentCommand", () => {
  test("parses a complete set with the announcement, hero, sections and chat number", () => {
    expect(parseContentCommand(["set", "--company", company, "--announcement", "Envíos a todo el Perú 🚚", "--hero-image", image,
      "--hero-alt", "Vestidos", "--sections", "on", "--chat-phone", "51987654321"])).toMatchObject({ success: true, data: { kind: "set", companyId: company,
      change: { announcement: "Envíos a todo el Perú 🚚", hero: { imageId: image, alt: "Vestidos" }, homeSections: true, chatPhone: "51987654321" } } });
  });

  test("clears what the removal options name and leaves the rest undefined", () => {
    const parsed = parseContentCommand(["set", "--company", company, "--no-hero", "--no-chat-phone", "--sections", "off"]);
    expect(parsed).toMatchObject({ success: true, data: { change: { hero: null, chatPhone: null, homeSections: false } } });
    expect(parsed.success && "announcement" in (parsed.data as { change: object }).change).toBe(false);
  });

  test("stops on a 91-character announcement, a hero without description and +51 987", () => {
    expect(parseContentCommand(["set", "--company", company, "--announcement", "a".repeat(91)])).toMatchObject({ success: false, error: { invalidFields: ["announcement"] } });
    expect(parseContentCommand(["set", "--company", company, "--hero-image", image])).toMatchObject({ success: false, error: { invalidFields: ["hero"] } });
    expect(parseContentCommand(["set", "--company", company, "--chat-phone", "+51 987"])).toMatchObject({ success: false, error: { invalidFields: ["chatPhone"] } });
  });

  test("rejects a missing company, unknown options, conflicting options and a bad sections value", () => {
    for (const argv of [["set"], ["set", "--company", "x"], ["set", "--company", company, "--nope"], ["set", "--company", company, "--no-hero", "--hero-image", image],
      ["set", "--company", company, "--sections", "maybe"], ["other", "--company", company], ["upload-image", "--company", company]]) {
      expect(parseContentCommand(argv)).toMatchObject({ success: false, error: { code: "INVALID_COMMAND" } });
    }
  });

  test("parses upload-image with its file", () => {
    expect(parseContentCommand(["upload-image", "--company", company, "--file", "hero.jpg"])).toMatchObject({ success: true, data: { kind: "upload-image", file: "hero.jpg" } });
  });
});

test("flags a hero over 150 KB or 1600 px wide", () => {
  expect(isOverHeroBudget({ bytes: 400_000, width: 2400 })).toBe(true);
  expect(isOverHeroBudget({ bytes: 100_000, width: 2400 })).toBe(true);
  expect(isOverHeroBudget({ bytes: 153_601, width: 1200 })).toBe(true);
  expect(isOverHeroBudget({ bytes: 153_600, width: 1600 })).toBe(false);
});
