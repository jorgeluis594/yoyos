import { err, ok } from "@shared/functional";
import { refreshContactNames, type ConversationIdentity } from "@mobile/features/whatsapp/application/refresh-contact-names";
import type { Session } from "@mobile/features/whatsapp/application/ports";

const identity = (n: number) => ({ accountId: "1@lid", chatId: `${n}@lid` }) as ConversationIdentity;
const session: Session = { companyId: "c1" as never, userId: "u1" as never, generation: 1 };

function setup(findContactNames: jest.Mock, current: () => Session | null = () => session) {
  const saveContactNames = jest.fn(async () => ok(undefined));
  const debug = jest.fn();
  const refresh = refreshContactNames({ api: { findContactNames }, store: { saveContactNames }, session: current, now: () => new Date(5), debug });
  return { refresh, saveContactNames, debug };
}

test("saves the names core answered, including the null that clears a name", async () => {
  const { refresh, saveContactNames } = setup(jest.fn(async () => ok([
    { accountId: "1@lid", chatId: "2@lid", customerName: "Lucía" }, { accountId: "1@lid", chatId: "3@lid", customerName: null },
  ])));
  expect(await refresh([identity(2), identity(3), identity(4)])).toEqual(ok(undefined));
  expect(saveContactNames).toHaveBeenCalledWith("c1", [
    { accountId: "1@lid", chatId: "2@lid", customerName: "Lucía" }, { accountId: "1@lid", chatId: "3@lid", customerName: null },
  ], new Date(5));
});

test("asks in batches of 500 conversations", async () => {
  const find = jest.fn(async (_batch: readonly unknown[]) => ok([]));
  const { refresh } = setup(find);
  await refresh(Array.from({ length: 1001 }, (_, n) => identity(n + 1)));
  expect(find.mock.calls.map(([batch]) => batch.length)).toEqual([500, 500, 1]);
});

test("a name answer received after the session changed is not saved", async () => {
  let generation = 1;
  const find = jest.fn(async () => { generation = 2; return ok([{ accountId: "1@lid", chatId: "2@lid", customerName: "Lucía" }]); });
  const { refresh, saveContactNames } = setup(find, () => ({ ...session, generation }));
  await refresh([identity(2)]);
  expect(saveContactNames).not.toHaveBeenCalled();
});

test("a failed refresh saves nothing and logs no identifying data", async () => {
  const { refresh, saveContactNames, debug } = setup(jest.fn(async () => err({ code: "NETWORK_ERROR" as const, message: "offline for +51987000114" })));
  expect(await refresh([identity(2)])).toEqual(err({ code: "NETWORK_ERROR", message: expect.any(String) }));
  expect(saveContactNames).not.toHaveBeenCalled();
  expect(debug).toHaveBeenCalledWith("contact_names_refresh_failed", { errorCode: "NETWORK_ERROR", batchSize: 1 });
});

test("ignores a contact core answered that was not asked for", async () => {
  const { refresh, saveContactNames } = setup(jest.fn(async () => ok([{ accountId: "1@lid", chatId: "9@lid", customerName: "Otro" }])));
  await refresh([identity(2)]);
  expect(saveContactNames).toHaveBeenCalledWith("c1", [], new Date(5));
});

test("does nothing without a session", async () => {
  const find = jest.fn();
  const { refresh } = setup(find, () => null);
  expect(await refresh([identity(2)])).toEqual(ok(undefined));
  expect(find).not.toHaveBeenCalled();
});
