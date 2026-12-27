/** Which code of the frame counts. The camera reports the codes it sees on almost every image; this turns that into reads. */

/** Adjustable: how long a code must be the only one seen before it counts. */
export const confirmAfterMs = 250;
/**
 * Adjustable: how long without being seen before a code is out of the frame, and counts again. The detector can skip a motionless
 * label: gaps of up to 4.4 s were seen on an emulator, longer than this (docs/cash-register.md, «Scanning with the camera»).
 */
export const outOfFrameMs = 2_500;

type SeenCode = Readonly<{ code: string; /** `Infinity` until it is reported again after being seen with another one. */ firstAt: number; lastAt: number; counted: boolean }>;
export type FrameState = Readonly<{ seen: readonly SeenCode[]; several: boolean }>;
export type FrameEvent = Readonly<{ type: "seen"; code: string; at: number }> | Readonly<{ type: "tick"; at: number }>;

export const emptyFrame: FrameState = { seen: [], several: false };

/** `read` is the code that counts now, once for each time it comes into the frame. */
export function frameStep(state: FrameState, event: FrameEvent): Readonly<{ state: FrameState; read: string | null }> {
  const { at } = event;
  let seen = state.seen.filter((item) => at - item.lastAt <= outOfFrameMs);
  if (event.type === "seen") {
    const before = seen.find((item) => item.code === event.code);
    const next = { code: event.code, firstAt: before && before.firstAt !== Infinity ? before.firstAt : at, lastAt: at, counted: before?.counted ?? false };
    seen = before ? seen.map((item) => item === before ? next : item) : [...seen, next];
  }
  const current = seen.filter((item) => at - item.lastAt < confirmAfterMs);
  // A report that finds another code in view starts the confirmation of both again.
  const together = event.type === "seen" && current.length > 1;
  if (together) seen = seen.map((item) => current.includes(item) && !item.counted ? { ...item, firstAt: Infinity } : item);
  const several = together || (state.several && current.length > 1);
  const due = several ? undefined : seen.find((item) => !item.counted && at - item.firstAt >= confirmAfterMs);
  if (due) seen = seen.map((item) => item === due ? { ...item, counted: true } : item);
  return { state: { seen, several }, read: due?.code ?? null };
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
