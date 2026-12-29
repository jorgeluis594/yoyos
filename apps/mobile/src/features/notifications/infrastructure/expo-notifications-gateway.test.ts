import * as Notifications from "expo-notifications";
import { createExpoNotificationsGateway, dismissShownNotices } from "./expo-notifications-gateway";

jest.mock("expo-notifications", () => ({ addPushTokenListener: jest.fn(), dismissAllNotificationsAsync: jest.fn() }));

const addPushTokenListener = jest.mocked(Notifications.addPushTokenListener);

function subscribe(onChange: (emit: (token: string) => void) => void = () => undefined) {
  const remove = jest.fn();
  let native: Parameters<typeof Notifications.addPushTokenListener>[0] = () => undefined;
  addPushTokenListener.mockImplementation((listener) => { native = listener; return { remove }; });
  const emit = (token: string) => native({ type: "android", data: token });
  const listener = jest.fn(() => onChange(emit));
  const unsubscribe = createExpoNotificationsGateway().onTokenChange(listener);
  return { emit, listener, unsubscribe, remove };
}

describe("push token changes", () => {
  it("does not loop when reading the token emits the same token again", () => {
    let reads = 0;
    const { emit, listener } = subscribe((emitAgain) => { if (++reads < 10) emitAgain("token-1"); });
    emit("token-1");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reports a token that really changed", () => {
    const { emit, listener } = subscribe();
    emit("token-1");
    emit("token-2");
    emit("token-2");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("removes the native listener when unsubscribed", () => {
    const { unsubscribe, remove } = subscribe();
    unsubscribe();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

test("dismissing the notices for a deletion reports a failure", async () => {
  jest.mocked(Notifications.dismissAllNotificationsAsync).mockRejectedValue(new Error("no"));
  await expect(dismissShownNotices()).rejects.toThrow("no");
  await expect(createExpoNotificationsGateway().dismissAll()).resolves.toBeUndefined();
});
