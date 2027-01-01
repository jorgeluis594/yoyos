import { messageWords } from "@core/src/shared/domain/message-words";

const stems = ["factur", "fatur"];
/** The tax numbers, with or without their digits stuck to them. */
const taxWord = /^(ruc|cnpj)\d*$/;
// «r u c» and «c n p j» are the dotted forms, whose dots split the letters.
const phrases = ["r u c", "c n p j", "razon social", "razao social", "nota fiscal", "mi empresa", "minha empresa", "nombre de la empresa", "nome da empresa"];

/** Whether a text that the intent stage did not read asks for a factura. «sin factura» counts too: in doubt it was asked. */
export function mentionsInvoice(text: string): boolean {
  const found = messageWords(text);
  const joined = ` ${found.join(" ")} `;
  return found.some((word) => taxWord.test(word) || stems.some((stem) => word.startsWith(stem))) || phrases.some((phrase) => joined.includes(` ${phrase} `));
}
