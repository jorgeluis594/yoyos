/** Every word of a text, one-letter ones included, without accents or case, split on anything that is not a letter or digit. No word lists, no morphology. */
export function messageWords(text: string): readonly string[] {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
}
