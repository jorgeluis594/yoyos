import { expect, test } from "vitest";
import { releasableMessages } from "@core/src/features/chats/domain/release";

const at = new Date("2026-12-31T10:00:00.000Z");
const later = (ms: number) => new Date(at.getTime() + ms);
const photo = { id: "photo", receivedAt: at, photoState: "pending" as const };
const text = { id: "text", receivedAt: later(1000), photoState: null };
const ids = (result: ReturnType<typeof releasableMessages>) => result.released.map((message) => message.id);

test("a text waits for an earlier photo and is released after two minutes", () => {
  const waiting = releasableMessages([photo, text], later(119_999), 120_000);
  expect(ids(waiting)).toEqual([]);
  expect(waiting.heldUntil).toEqual(later(120_000));
  const expired = releasableMessages([photo, text], later(120_000), 120_000);
  expect(ids(expired)).toEqual(["text"]);
  expect(expired.heldUntil).toBeNull();
});

test("what came before the photo goes, and a photo alone holds nothing", () => {
  const earlier = { id: "earlier", receivedAt: later(-1000), photoState: null };
  expect(ids(releasableMessages([earlier, photo], at, 120_000))).toEqual(["earlier"]);
  expect(releasableMessages([photo], at, 120_000).heldUntil).toBeNull();
});

test("an unavailable photo is released like any message", () => {
  expect(ids(releasableMessages([{ ...photo, photoState: "unavailable" }, text], at, 120_000))).toEqual(["photo", "text"]);
});
