import { err, ok } from "@shared/functional";
import { repeatWhileInDoubt, afterFailedWrite } from "@mobile/features/orders/in-doubt-composition";
import { resolvePending, type PendingWrite } from "@mobile/features/whatsapp/application/resolve-pending";

const add: PendingWrite = { kind: "add", messageId: "m", pendingId: "p", revision: "r", resolutionId: "id-1", variantId: "v", quantity: 1, seen: null, label: "Polo" };
const lost = () => err({ code: "NETWORK_ERROR", message: "lost" });
const make = (addCall: jest.Mock) => resolvePending({
  api: { add: addCall, decline: jest.fn(), ask: jest.fn(), undo: jest.fn() },
  repeat: (attempt, options) => repeatWhileInDoubt(attempt, { ...options, wait: async () => undefined }),
  afterFailure: afterFailedWrite,
});

test("verifies a lost answer with the same id", async () => {
  const call = jest.fn().mockResolvedValueOnce(lost()).mockResolvedValueOnce(ok(undefined));
  const onInDoubt = jest.fn();
  expect(await make(call)(add, false, onInDoubt)).toEqual({ kind: "saved", question: null });
  expect(onInDoubt).toHaveBeenCalledTimes(1);
  expect(call.mock.calls.map(([input]) => input.resolutionId)).toEqual(["id-1", "id-1"]);
});

test("an error of the phone after a lost answer stays in doubt, and alone means nothing was sent", async () => {
  const phone = () => err({ code: "SECURE_STORAGE_ERROR", message: "x" });
  const after = jest.fn().mockResolvedValueOnce(lost()).mockResolvedValue(phone());
  expect(await make(after)(add, false, jest.fn())).toEqual({ kind: "in_doubt" });
  expect(await make(jest.fn().mockResolvedValue(phone()))(add, true, jest.fn())).toEqual({ kind: "in_doubt" });
  expect(await make(jest.fn().mockResolvedValue(phone()))(add, false, jest.fn())).toEqual({ kind: "not_sent" });
});

test("a refusal of core is definite", async () => {
  const error = { code: "PENDING_RESOLVED", message: "x" };
  expect(await make(jest.fn().mockResolvedValue(err(error)))(add, true, jest.fn())).toEqual({ kind: "refused", error });
});
