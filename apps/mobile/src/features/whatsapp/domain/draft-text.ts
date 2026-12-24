/** The box with a suggested question in it: what was written stays, and a question already there is not repeated. */
export function addQuestion(draft: string, question: string): string {
  if (draft.includes(question)) return draft;
  if (draft.trim() === "") return question;
  return draft.endsWith("\n") ? `${draft}${question}` : `${draft}\n${question}`;
}
