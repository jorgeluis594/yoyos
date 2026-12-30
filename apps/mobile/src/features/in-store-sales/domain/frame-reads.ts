/**
 * Which code of the frame counts. The camera reports the codes it sees on almost every image; this turns that into reads, and says
 * when a code that was read is still there.
 */

/** Adjustable: how long a code must be the only one seen before it counts. */
export const confirmAfterMs = 250;
/** Adjustable: how long after its read a code that is still seen asks for the quantity of its product. */
export const askQuantityAfterMs = 2_500;
/**
 * Adjustable: how long without being seen before a code that was read and has not asked is out of the frame, so the next sight of it is
 * a new read. Short, so a second unit passed soon after the first is noticed. The detector can skip a motionless label for longer (gaps
 * of up to 4.4 s were seen on an emulator), so a new read is never enough to add a second unit (docs/cash-register.md, «Scanning with
 * the camera»).
 */
export const readAgainAfterMs = 1_000;
/** Adjustable: the same for a code that already asked, or has not been read yet. Longer, so one that stays does not ask over and over. */
export const forgetAfterMs = 2_500;

type SeenCode = Readonly<{
  code: string;
  /** `Infinity` until it is reported again after being seen with another one. */
  firstAt: number;
  lastAt: number;
  readAt: number | null;
  /** It does not ask again until it has been out of the frame. */
  asked: boolean;
}>;
export type FrameState = Readonly<{ seen: readonly SeenCode[]; several: boolean }>;
const unseenLimit = ({ readAt, asked }: SeenCode) => readAt !== null && !asked ? readAgainAfterMs : forgetAfterMs;

/** `covered` takes the place of the others while a question is over the camera: what it sees then is ignored. */
export type FrameEvent = Readonly<{ type: "seen"; code: string; at: number }> | Readonly<{ type: "tick"; at: number }>
  | Readonly<{ type: "covered"; code: string | null; at: number }>;

export const emptyFrame: FrameState = { seen: [], several: false };

/**
 * `read` is the code that counts now, once for each time it comes into the frame. `held` is one still seen `askQuantityAfterMs`
 * after its read, also once.
 */
export function frameStep(state: FrameState, event: FrameEvent): Readonly<{ state: FrameState; read: string | null; held: string | null }> {
  const { at } = event;
  if (event.type === "covered") {
    // What was already read is kept, however long the detector skips it, so a label that stays does not ask again once uncovered;
    // the rest starts over then.
    const kept = state.seen.filter((item) => item.readAt !== null).map((item) => ({ ...item, asked: true, lastAt: item.code === event.code ? at : item.lastAt }));
    return { state: { seen: kept, several: false }, read: null, held: null };
  }
  let seen = state.seen.filter((item) => at - item.lastAt <= unseenLimit(item));
  if (event.type === "seen") {
    const before = seen.find((item) => item.code === event.code);
    const next = { code: event.code, firstAt: before && before.firstAt !== Infinity ? before.firstAt : at, lastAt: at,
      readAt: before?.readAt ?? null, asked: before?.asked ?? false };
    seen = before ? seen.map((item) => item === before ? next : item) : [...seen, next];
  }
  const current = seen.filter((item) => at - item.lastAt < confirmAfterMs);
  // A report that finds another code in view starts the confirmation of both again.
  const together = event.type === "seen" && current.length > 1;
  if (together) seen = seen.map((item) => current.includes(item) && item.readAt === null ? { ...item, firstAt: Infinity } : item);
  const several = together || (state.several && current.length > 1);
  const due = several ? undefined : seen.find((item) => item.readAt === null && at - item.firstAt >= confirmAfterMs);
  if (due) seen = seen.map((item) => item === due ? { ...item, readAt: at } : item);
  // Only a report asks: a code that left does not ask by the clock alone.
  const still = several || event.type !== "seen" ? undefined
    : seen.find((item) => item.code === event.code && !item.asked && item.readAt !== null && at - item.readAt > askQuantityAfterMs);
  if (still) seen = seen.map((item) => item === still ? { ...item, asked: true } : item);
  return { state: { seen, several }, read: due?.code ?? null, held: still?.code ?? null };
}

/** Android's `data` is formatted for people, so the raw value comes first; it sends the text `null` when there is none. */
export const codeOf = ({ data, raw }: Readonly<{ data: string; raw?: string }>): string => raw && raw !== "null" ? raw : data;

export type Box = Readonly<{ origin: Readonly<{ x: number; y: number }>; size: Readonly<{ width: number; height: number }> }>;

/** A code counts, and disturbs another one, only when its center is inside the frame drawn on screen. */
export function insideFrame(code: Box, frame: Box): boolean {
  const x = code.origin.x + code.size.width / 2;
  const y = code.origin.y + code.size.height / 2;
  return x >= frame.origin.x && x <= frame.origin.x + frame.size.width && y >= frame.origin.y && y <= frame.origin.y + frame.size.height;
}
