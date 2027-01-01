import { expect, test } from "vitest";
import { hasKeyword, parseKeyword, type Keyword } from "@core/src/features/automatic-replies/domain/taking/keyword";

test("a keyword is one word of 3 to 30 letters or numbers", () => {
  for (const value of ["asistente", " assistente ", "Ya1", "ñandú", "a".repeat(30)])
    expect(parseKeyword(value)).toMatchObject({ success: true, data: value.trim() });
  for (const value of ["", "   "]) expect(parseKeyword(value)).toMatchObject({ success: false, error: { code: "empty" } });
  for (const value of ["mi asistente", "ya", "a".repeat(31), "hola!", "🤖🤖🤖"])
    expect(parseKeyword(value)).toMatchObject({ success: false, error: { code: "format" } });
});

test("the keyword is found as a whole word without case or accents", () => {
  const keyword = "asistente" as Keyword;
  for (const text of ["asistente", "Te paso con mi ASISTENTE.", "¿asistenté?", "ya,asistente,ya"]) expect(hasKeyword(text, keyword)).toBe(true);
  for (const text of ["asistentes", "miasistente", "asis tente", ""]) expect(hasKeyword(text, keyword)).toBe(false);
});
