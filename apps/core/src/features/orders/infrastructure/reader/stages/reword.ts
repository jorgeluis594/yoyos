/** The instructions of an earlier version with its wording tied to a kind of option replaced; a phrase that is no longer there is a mistake, not a silent no-op. */
export const reword = (instructions: string, phrases: readonly (readonly [string, string])[]): string => phrases.reduce((text, [from, to]) => {
  if (!text.includes(from)) throw new Error(`The instructions no longer say: ${from}`);
  return text.replaceAll(from, to);
}, instructions);
