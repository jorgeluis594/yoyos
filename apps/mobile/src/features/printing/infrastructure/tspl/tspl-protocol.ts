import type { LabelBitmap } from "@mobile/features/printing/infrastructure/tspl/label-pixels";
import type { LabelPaper } from "@mobile/features/printing/domain/printing";

/** The TSPL the two printers understand: pure functions, no I/O. */
export type TsplModel = "XP-420B" | "TD402S";
export type PrinterStatus = Readonly<{ coverOpen: boolean; noLabels: boolean }>;

// Gap between labels. Initial value, to be adjusted with a physical printer.
const gapMm = 3;

const ascii = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0));

export const statusQuery = ascii("\x1b!?");
export const modelQuery = ascii("~!T\r\n");

/** The status is one byte; an empty or longer reply means the printer does not report it. */
export function parseStatus(reply: Uint8Array): PrinterStatus | null {
  return reply.length === 1 ? { coverOpen: (reply[0] & 0x01) !== 0, noLabels: (reply[0] & 0x04) !== 0 } : null;
}

/** Reads the model from a reply or a Bluetooth name, whatever its case, separators or suffix. */
export function modelIn(text: string): TsplModel | null {
  const plain = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (plain.includes("XP420B")) return "XP-420B";
  return plain.includes("TD402S") ? "TD402S" : null;
}

export const parseModel = (reply: Uint8Array): TsplModel | null => modelIn(String.fromCharCode(...reply.subarray(0, 256)));

/**
 * The printer may act on `ESC !` and `~!` wherever they appear, even inside the drawing.
 * The `!` that follows becomes `#`, which only whitens one dot.
 */
function withoutImmediateCommands(bitmap: Uint8Array): Uint8Array {
  const safe = bitmap.slice();
  for (let index = 1; index < safe.length; index++) {
    if (safe[index] === 0x21 && (safe[index - 1] === 0x1b || safe[index - 1] === 0x7e)) safe[index] = 0x23;
  }
  return safe;
}

export function encodeLabelJob(pixels: LabelBitmap, { format }: LabelPaper, copies = 1): Uint8Array {
  const rowBytes = Math.ceil(pixels.widthPx / 8);
  const head = ascii([
    // Ends the line of the status query, for a printer that does not know it and would join it to SIZE.
    "",
    `SIZE ${format.widthMm} mm,${format.heightMm} mm`,
    `GAP ${gapMm} mm,0 mm`,
    "DIRECTION 1",
    "REFERENCE 0,0",
    "CLS",
    `BITMAP 0,0,${rowBytes},${pixels.heightPx},0,`,
  ].join("\r\n"));
  const tail = ascii(`\r\nPRINT 1,${copies}\r\n`);
  const job = new Uint8Array(head.length + pixels.bytes.length + tail.length);
  job.set(head);
  job.set(withoutImmediateCommands(pixels.bytes), head.length);
  job.set(tail, head.length + pixels.bytes.length);
  return job;
}
