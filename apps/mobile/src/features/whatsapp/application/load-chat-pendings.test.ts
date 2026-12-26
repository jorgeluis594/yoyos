import { err, ok } from "@shared/functional";
import { loadChatPendings } from "@mobile/features/whatsapp/application/load-chat-pendings";

const ids = (count: number) => Array.from({ length: count }, (_, index) => `m${count - index}`);
const answer = (batch: readonly string[]) => ok({ pendings: [], current: null, resolutions: [{ id: `r-${batch[0]}`, messageId: batch[0] as never, byMe: true, added: null, undo: { kind: "none" as const } }] });

test("asks the newest batch every time and older ones only when their messages change", async () => {
  const read = jest.fn(async (batch: readonly string[]) => answer(batch));
  const load = loadChatPendings({ api: { read } });
  const first = await load(ids(150));
  // The older block is cut from the oldest message.
  expect(read.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100]);
  if (!first.success) throw new Error("failed");
  read.mockClear();
  const second = await load(ids(151), first.data.older);
  // A new message only enters the newest batch.
  expect(read).toHaveBeenCalledTimes(1);
  expect(second.success && second.data.pendings.resolutions.map((resolution) => resolution.id)).toEqual(["r-m1", "r-m151"]);
});

test("fails when the newest batch cannot be read", async () => {
  const error = { code: "NETWORK_ERROR" as const, message: "x" };
  expect(await loadChatPendings({ api: { read: async () => err(error) } })(ids(3))).toEqual(err(error));
});

test("a resolution undone elsewhere does not survive in a cached older block", async () => {
  const resolution = { id: "r", messageId: "m60" as never, byMe: true, added: null, undo: { kind: "none" as const } };
  let resolutions: readonly (typeof resolution)[] = [resolution];
  const load = loadChatPendings({ api: { read: async () => ok({ pendings: [], current: null, resolutions }) } });
  const first = await load(ids(150));
  if (!first.success) throw new Error("failed");
  resolutions = [];
  const older = new Map([...first.data.older].map(([key]) => [key, [resolution]]));
  const second = await load(ids(150), older);
  // m60 is one of the newest hundred, so the cached copy is ignored.
  expect(second.success && second.data.pendings.resolutions).toEqual([]);
});

test("a resolution undone while its message was among the newest does not come back when many messages arrive", async () => {
  const resolution = { id: "r", messageId: "m60" as never, byMe: true, added: null, undo: { kind: "none" as const } };
  let core: readonly (typeof resolution)[] = [resolution];
  const load = loadChatPendings({ api: { read: async (batch) => ok({ pendings: [], current: null, resolutions: core.filter((each) => batch.includes(each.messageId)) }) } });
  const first = await load(ids(150));
  if (!first.success) throw new Error("failed");
  core = [];
  const second = await load(ids(150), first.data.older);
  if (!second.success) throw new Error("failed");
  // A hundred more messages: m60 is now read only from the cached block.
  const third = await load(ids(250), second.data.older);
  expect(third.success && third.data.pendings.resolutions).toEqual([]);
});
