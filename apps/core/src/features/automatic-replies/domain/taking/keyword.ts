import { foldedText } from "@shared/comparable-text";
import type { Keyword } from "@shared/reply-keyword";

export { parseKeyword, type Keyword, type KeywordError } from "@shared/reply-keyword";

/** The keyword as a whole word of the text, without case or accents. */
export function hasKeyword(text: string, keyword: Keyword): boolean {
  return foldedText(text).split(/[^\p{L}\p{N}]+/u).includes(foldedText(keyword));
}
