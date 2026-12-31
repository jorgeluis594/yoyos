import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { bringMessagePhoto, type BringMessagePhotoDependencies } from "@core/src/features/chats/application/bring-message-photo";
import type { MessagePhotoDue } from "@core/src/features/chats/application/events";

const payload = { companyId: randomUUID(), chatId: "chat", messageId: "message", mediaId: "media", history: false } as unknown as MessagePhotoDue;
const file = { bytes: new Uint8Array([1]), filename: "photo.jpg", declaredContentType: "image/jpeg" };
const signal = new AbortController().signal;

function dependencies() {
  return {
    isPending: vi.fn<BringMessagePhotoDependencies["isPending"]>(async () => ok(true)),
    fetchPhoto: vi.fn<BringMessagePhotoDependencies["fetchPhoto"]>(async () => ok(file)),
    storeImage: vi.fn<BringMessagePhotoDependencies["storeImage"]>(async () => ok({ id: "image" })),
    deleteImage: vi.fn<BringMessagePhotoDependencies["deleteImage"]>(async () => undefined),
    settlePhoto: vi.fn<BringMessagePhotoDependencies["settlePhoto"]>(async () => ok({ kind: "stored" })),
    giveUpPhoto: vi.fn<BringMessagePhotoDependencies["giveUpPhoto"]>(async () => ok(true)),
    release: vi.fn<BringMessagePhotoDependencies["release"]>(async () => ok(undefined)),
    reportStored: vi.fn<BringMessagePhotoDependencies["reportStored"]>(),
    reportFailed: vi.fn<BringMessagePhotoDependencies["reportFailed"]>(),
  };
}

test("stores the photo, keeps the image and releases the chat", async () => {
  const deps = dependencies();
  expect(await bringMessagePhoto(payload, signal, deps)).toEqual(ok(null));
  expect(deps.settlePhoto).toHaveBeenCalledWith({ chatId: "chat", messageId: "message", imageId: "image" });
  expect(deps.deleteImage).not.toHaveBeenCalled();
  expect(deps.release).toHaveBeenCalledWith({ chatId: "chat" });
});

test("a row that no longer waits only releases the chat", async () => {
  const deps = dependencies();
  deps.isPending.mockResolvedValue(ok(false));
  await bringMessagePhoto(payload, signal, deps);
  expect(deps.fetchPhoto).not.toHaveBeenCalled();
  expect(deps.release).toHaveBeenCalled();
});

test("the image just stored is deleted when the message already has the phone's", async () => {
  for (const settled of [{ kind: "not_pending" }, { kind: "paired", messageId: "phone", deltaMs: 0 }] as const) {
    const deps = dependencies();
    deps.settlePhoto.mockResolvedValue(ok(settled));
    await bringMessagePhoto(payload, signal, deps);
    expect(deps.deleteImage).toHaveBeenCalledWith("image");
  }
});

test("a permanent failure ends the photo and any other one is retried", async () => {
  for (const code of ["PHOTO_GONE", "CONNECTION_ENDED", "IMAGE_TOO_LARGE"] as const) {
    const deps = dependencies();
    deps.fetchPhoto.mockResolvedValue(err({ code, message: "No" }));
    expect(await bringMessagePhoto(payload, signal, deps)).toEqual(ok(null));
    expect(deps.giveUpPhoto).toHaveBeenCalledWith({ chatId: "chat", messageId: "message" });
    expect(deps.release).toHaveBeenCalled();
  }
  const invalid = dependencies();
  invalid.storeImage.mockResolvedValue(err({ code: "INVALID_IMAGE", message: "No" }));
  await bringMessagePhoto(payload, signal, invalid);
  expect(invalid.giveUpPhoto).toHaveBeenCalled();
  const passing = dependencies();
  passing.fetchPhoto.mockResolvedValue(err({ code: "PROVIDER_UNAVAILABLE", message: "Later" }));
  expect(await bringMessagePhoto(payload, signal, passing)).toMatchObject({ success: false, error: { code: "PROVIDER_UNAVAILABLE" } });
  expect(passing.giveUpPhoto).not.toHaveBeenCalled();
});

test("a photo that was no longer pending is not reported as failed", async () => {
  const deps = dependencies();
  deps.giveUpPhoto.mockResolvedValue(ok(false));
  deps.fetchPhoto.mockResolvedValue(err({ code: "PHOTO_GONE", message: "No" }));
  expect(await bringMessagePhoto(payload, signal, deps)).toEqual(ok(null));
  expect(deps.reportFailed).not.toHaveBeenCalled();
  expect(deps.release).toHaveBeenCalled();
});
