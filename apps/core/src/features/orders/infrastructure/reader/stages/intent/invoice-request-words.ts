import { messageWords } from "@core/src/shared/domain/message-words";

const stems = ["factur", "fatur"];
const words: ReadonlySet<string> = new Set(["ruc", "cnpj"]);
const phrases = ["razon social", "nota fiscal", "mi empresa", "nombre de la empresa"];

/** Whether a text that the intent stage did not read asks for a factura. «sin factura» counts too: in doubt it was asked. */
export function mentionsInvoice(text: string): boolean {
  const found = messageWords(text);
  const joined = ` ${found.join(" ")} `;
  return found.some((word) => words.has(word) || stems.some((stem) => word.startsWith(stem))) || phrases.some((phrase) => joined.includes(` ${phrase} `));
}
