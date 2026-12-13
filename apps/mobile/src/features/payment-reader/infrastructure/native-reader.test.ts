import { err, ok } from "@shared/functional";
import { notificationReader } from "@mobile/modules/notification-reader";
import { nativeReader } from "./native-reader";

jest.mock("@mobile/modules/notification-reader", () => ({
  notificationReader: {
    configure: jest.fn(), readConfiguration: jest.fn(), listCaptured: jest.fn(), remove: jest.fn(),
    markFailed: jest.fn(), resetFailed: jest.fn(), clear: jest.fn(),
  },
}));
const module = notificationReader as unknown as Record<string, jest.Mock>;

test("passes captures through and maps native errors to reader errors", async () => {
  const entry = { id: "a", packageName: "p", title: "t", text: "x", postedAt: 1, status: "pending" };
  module.listCaptured!.mockResolvedValue(ok([entry]));
  expect(await nativeReader.listCaptured()).toEqual(ok([entry]));
  module.clear!.mockResolvedValue(err({ code: "UNSUPPORTED", message: "Android only" }));
  expect(await nativeReader.clear()).toEqual(err({ code: "UNSUPPORTED", message: "Android only" }));
});

test("sends the configuration and failure marks to the module", async () => {
  module.configure!.mockResolvedValue(ok(undefined));
  module.markFailed!.mockResolvedValue(ok(undefined));
  await nativeReader.configure({ enabled: true, ownerKey: "u:c", packages: ["p"], maxAgeMs: 10 });
  expect(module.configure).toHaveBeenCalledWith({ enabled: true, ownerKey: "u:c", packages: ["p"], maxAgeMs: 10 });
  await nativeReader.markFailed(["a"], "refused");
  expect(module.markFailed).toHaveBeenCalledWith(["a"], "refused");
});
