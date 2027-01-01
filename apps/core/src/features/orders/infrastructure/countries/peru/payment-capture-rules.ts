import type { CaptureRules } from "@core/src/features/orders/domain/payment-capture";

const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "set", "oct", "nov", "dic"];
/** Peru keeps the same offset all year. */
const hoursBehindUtc = 5;
/** «23 oct 2026 · 09:41», «05 de enero de 2027 - 3:20 p. m.» or «30/12/2026 10:32». */
const written = /\b(\d{1,2})(?: ?(?:de )?(ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)[a-z]*\.? ?(?:del? )?|\/(\d{1,2})\/)(20\d{2})(?:[^0-9]{0,10}(\d{1,2}):(\d{2})(?: ?([ap])\.? ?m)?)?/;

function paidAt(text: string): Date | null {
  const match = written.exec(text);
  if (!match) return null;
  const [, day, monthName, monthNumber, year, hour = "0", minute = "0", half] = match;
  const month = monthName ? months.indexOf(monthName === "sep" ? "set" : monthName) : Number(monthNumber) - 1;
  const hours = half ? (Number(hour) % 12) + (half === "p" ? 12 : 0) : Number(hour);
  const date = new Date(Date.UTC(Number(year), month, Number(day), hours, Number(minute)));
  if (month < 0 || month > 11 || hours > 23 || Number(minute) > 59 || date.getUTCDate() !== Number(day)) return null;
  return new Date(date.getTime() + hoursBehindUtc * 3_600_000);
}

export const peruCaptureRules: CaptureRules = {
  currency: "PEN",
  marks: [
    /\byap(?:e|eo|easte|earon)\b/,
    /\bplin\b/,
    /\b(?:bcp|interbank|bbva|scotiabank|banbif|mibanco|banco de la nacion|banco de credito)\b/,
    // Bank apps often show their name only as a logo.
    /\btransferencia (?:exitosa|realizada|enviada)\b/,
  ],
  // «¡Yapeaste!», «Operación exitosa», «Constancia de transferencia». Not a seller asking for one («Envía tu constancia de pago») or talking of a payment
  // still to be made («si ya yapeaste», «la foto del pago realizado»).
  finished: [
    /(?<!\b(?:si|cuando|si ya|cuando ya) )\b(?:yapeaste|plineaste|te yapearon)\b/,
    /(?<!\b(?:el|del|su|un|tu) )\b(?:operacion|transferencia|transaccion|pago|envio|yapeo|plineo) (?:exitos[ao]|realizad[ao]|enviad[ao])\b/,
    /(?<!\b(?:tu|su|la|una|envia|envie|enviame|manda|mande|mandame) )\bconstancia de (?:transferencia|operacion|pago)\b/,
  ],
  // «S/ 43», «S/43.00», «S/. 1,200.50». The engine often reads the slash as «I», which only counts before an amount with cents («SI 35.00»).
  amount: /\bs(?: ?[/|] ?\.? ?|[i1l] (?=[\d,]+\.\d{2}))(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?!\d)/g,
  // «Nro. de operación 123456», «N.° de operación 123456», «Código de operación: 00123456», «Operación N° 123456», «Operación: YP-000318».
  // A number that may go on («0034 5678») is not read: a wrong one would take two payments as one. A date or a time may follow it.
  operationNumber: /(?:(?:n(?:ro|um(?:ero)?|o)? ?[.°º]{0,2} ?(?:de )?|codigo (?:de )?)operacion|operacion(?= ?(?:[:#]|n(?:ro|um(?:ero)?)?(?![a-z])|no ?[.°º])))[^0-9]{0,30}?((?:[a-z]{1,3}-)?\d{4,14})(?![a-z0-9]|[^a-z0-9]{1,3}(?!\d{1,2}(?:\/\d|:\d{2}| ?(?:de )?(?:ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)))\d)/,
  paidAt,
};
