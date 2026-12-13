/** Text compared without case, accents or spaces: the one comparison of method names and wallet providers. */
export function comparableText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/gu, "").toLowerCase();
}
