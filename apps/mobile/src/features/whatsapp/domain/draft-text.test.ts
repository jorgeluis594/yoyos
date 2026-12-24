import { addQuestion } from "@mobile/features/whatsapp/domain/draft-text";

const question = "Polo básico: ¿en qué talla, S, M o L?";

test("a question is added below the text and never twice", () => {
  expect(addQuestion("", question)).toBe(question);
  expect(addQuestion("  ", question)).toBe(question);
  expect(addQuestion("Hola Carla", question)).toBe(`Hola Carla\n${question}`);
  expect(addQuestion("Hola Carla\n", question)).toBe(`Hola Carla\n${question}`);
  const added = addQuestion("Hola Carla", question);
  expect(addQuestion(added, question)).toBe(added);
  expect(addQuestion(`${question} gracias`, question)).toBe(`${question} gracias`);
});
