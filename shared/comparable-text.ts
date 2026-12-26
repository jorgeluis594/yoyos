/** Text compared without case or accents, as core compares the names and values of an attribute. */
export function foldedText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Text compared without case, accents or spaces: the one comparison of method names and wallet providers. */
export function comparableText(text: string): string {
  return foldedText(text).replace(/\s+/gu, "");
}
