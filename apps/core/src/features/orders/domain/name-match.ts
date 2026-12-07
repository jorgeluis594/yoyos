/** Language data of a country: words that never count as matching words. */
export type NameMatchRules = Readonly<{ particles: ReadonlySet<string> }>;
/** A normalized word of a name; `cut` when the notification truncated it («Quis*»). */
export type NameWord = Readonly<{ text: string; cut: boolean }>;

const maxWords = 8;
const minTypoLetters = 5;

/** NFD without combining marks (so «ñ» becomes «n»), lowercase, split on anything that is not a letter or «*»; particles, single-letter words (initials) and repeated words are dropped. */
export function nameWords(name: string, rules: NameMatchRules): readonly NameWord[] {
  const words: NameWord[] = [];
  for (const token of name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}*]+/u)) {
    const text = token.replaceAll("*", "");
    if (text.length < 2 || rules.particles.has(text) || words.some((word) => word.text === text)) continue;
    words.push({ text, cut: token.endsWith("*") });
    if (words.length === maxWords) break;
  }
  return words;
}

/** Whether two words differ by at most one inserted, deleted or changed letter. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  if (start === a.length || start === b.length) return true;
  const rest = (word: string, from: number) => word.slice(from);
  if (a.length === b.length) return rest(a, start + 1) === rest(b, start + 1);
  return a.length > b.length ? rest(a, start + 1) === rest(b, start) : rest(a, start) === rest(b, start + 1);
}

/** Equal; a cut sender word that starts the buyer's word; or one edit between words of five letters or more. */
export function wordsMatch(buyer: NameWord, sender: NameWord): boolean {
  if (buyer.text === sender.text) return true;
  if (sender.cut) return buyer.text.startsWith(sender.text);
  return buyer.text.length >= minTypoLetters && sender.text.length >= minTypoLetters && withinOneEdit(buyer.text, sender.text);
}

/** Two different buyer words match two different sender words. Fewer than two words on either side never match. */
export function namesMatch(buyerName: string, senderName: string, rules: NameMatchRules): boolean {
  const buyer = nameWords(buyerName, rules);
  const sender = nameWords(senderName, rules);
  if (buyer.length < 2 || sender.length < 2) return false;
  for (let i = 0; i < buyer.length; i += 1) for (let k = 0; k < sender.length; k += 1) {
    if (!wordsMatch(buyer[i], sender[k])) continue;
    for (let j = 0; j < buyer.length; j += 1) for (let l = 0; l < sender.length; l += 1)
      if (j !== i && l !== k && wordsMatch(buyer[j], sender[l])) return true;
  }
  return false;
}
