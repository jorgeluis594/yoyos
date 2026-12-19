const units = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince",
  "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const tens = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const hundreds = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

/** 0..999 in words; `1` is «uno» and the caller apocopates it before a noun. */
function belowThousand(value: number): string {
  if (value === 100) return "cien";
  const hundred = Math.floor(value / 100);
  const rest = value % 100;
  const restWords = rest < 30 ? (rest === 0 ? "" : units[rest]!) : rest % 10 === 0 ? tens[rest / 10]! : `${tens[Math.floor(rest / 10)]} y ${units[rest % 10]}`;
  return [hundreds[hundred], restWords].filter(Boolean).join(" ");
}

/** Before «mil» and «millón» the last «uno» loses its vowel: «veintiún mil», «un millón». */
const apocopate = (words: string) => words.replace(/veintiuno$/, "veintiún").replace(/uno$/, "un");

function wholeWords(value: number): string {
  if (value === 0) return units[0]!;
  if (value < 1000) return belowThousand(value);
  if (value < 1_000_000) {
    const thousands = Math.floor(value / 1000);
    const rest = value % 1000;
    const head = thousands === 1 ? "mil" : `${apocopate(belowThousand(thousands))} mil`;
    return rest === 0 ? head : `${head} ${belowThousand(rest)}`;
  }
  const millions = Math.floor(value / 1_000_000);
  const rest = value % 1_000_000;
  const head = millions === 1 ? "un millón" : `${apocopate(wholeWords(millions))} millones`;
  return rest === 0 ? head : `${head} ${wholeWords(rest)}`;
}

/** «Son» line of the document: 89.00 → «ochenta y nueve con 00/100 soles». Works in cents so no floating point reaches the words. */
export function amountInWords(amount: number): string {
  const cents = Math.round(amount * 100);
  const whole = Math.floor(cents / 100);
  return `${wholeWords(whole)} con ${String(cents % 100).padStart(2, "0")}/100 soles`;
}
