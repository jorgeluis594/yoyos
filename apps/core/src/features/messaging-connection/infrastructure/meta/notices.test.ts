import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { addressChallengeOf, noticesOf, signatureRefusalOf } from "@core/src/features/messaging-connection/infrastructure/meta/notices";

const appId = "100200300";
const time = 1_800_000_000;
const cutAt = new Date(time * 1000);
const partner = { waba_id: "555", owner_business_id: "777" };
const delivery = (value: unknown, field = "account_update") => ({ id: "900", time, changes: [{ field, value }] });
const read = (...entry: unknown[]) => noticesOf(Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry })), appId);
const noMessages = { delivery: { groups: [], statuses: [], answeredSyncs: [], unsupported: 0 }, invalidFields: [] as string[] };
const cutOfAccount = (externalAccountId: string) => ({ ...noMessages, cuts: [{ externalAccountId, cutAt }], ignored: 0, invalid: 0 });
const nothing = { ...noMessages, cuts: [], ignored: 1, invalid: 0 };

test.each([
  [{ event: "PARTNER_REMOVED", waba_info: partner }, cutOfAccount("555")],
  [{ event: "PARTNER_REMOVED", waba_info: partner, disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" } }, cutOfAccount("555")],
  [{ event: "PARTNER_APP_UNINSTALLED", waba_info: { ...partner, partner_app_id: appId } }, cutOfAccount("555")],
  [{ event: "ACCOUNT_OFFBOARDED" }, cutOfAccount("900")],
  [{ event: "ACCOUNT_DELETED" }, cutOfAccount("900")],
  [{ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "DISABLE" } }, cutOfAccount("900")],
  [{ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "SCHEDULE_FOR_DISABLE" } }, nothing],
  [{ event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } }, nothing],
  [{ event: "ACCOUNT_RECONNECTED" }, nothing],
  [{ event: "PARTNER_ADDED", waba_info: partner }, nothing],
  [{ event: "ACCOUNT_RESTRICTION", restriction_info: [] }, nothing],
  [{ event: "ACCOUNT_VIOLATION" }, nothing],
  [{ event: "SOMETHING_NEW" }, nothing],
])("maps each account notice to a cut or to nothing: %j", (value, expected) => {
  expect(read(delivery(value))).toEqual(expected);
});

test.each(["message_template_status_update", "phone_number_quality_update"])("ignores a %s notice without reading its content", (field) => {
  expect(read(delivery({ event: "PARTNER_REMOVED", anything: true }, field))).toEqual(nothing);
});

test("takes the account of a removed partner from its own field and not from the entry", () => {
  expect(read(delivery({ event: "PARTNER_REMOVED", waba_info: partner })).cuts).toEqual([{ externalAccountId: "555", cutAt }]);
  expect(read(delivery({ event: "PARTNER_REMOVED" }))).toEqual({ ...noMessages, invalidFields: ["account_update"], cuts: [], ignored: 0, invalid: 1 });
});

test("ignores that our app was uninstalled when the notice names another app", () => {
  expect(read(delivery({ event: "PARTNER_APP_UNINSTALLED", waba_info: { ...partner, partner_app_id: "999" } }))).toEqual(nothing);
});

test("a readable cut is kept when another notice of the same delivery is not readable", () => {
  const removed = delivery({ event: "ACCOUNT_DELETED" });
  expect(read({ id: "901" }, removed, delivery({}), { ...removed, time: "yesterday" })).toEqual({ ...noMessages, invalidFields: ["account_update"], cuts: [{ externalAccountId: "900", cutAt }], ignored: 0, invalid: 3 });
});

test("a cut without a valid time is not readable", () => {
  const removed = delivery({ event: "ACCOUNT_DELETED" });
  const unreadable = { ...noMessages, invalidFields: ["account_update"], cuts: [], ignored: 0, invalid: 1 };
  expect(read({ ...removed, time: undefined })).toEqual(unreadable);
  expect(read({ ...removed, time: 0 })).toEqual(unreadable);
});

test.each(["not json", "null", "{}", '{"entry":1}'])("a body that is not a delivery is one unreadable notice: %s", (body) => {
  expect(noticesOf(Buffer.from(body), appId)).toEqual({ ...noMessages, cuts: [], ignored: 0, invalid: 1 });
});

test("proves only the exact bytes signed with the app secret", () => {
  const body = Buffer.from('{"entry":[]}');
  const signature = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
  expect(signatureRefusalOf(body, signature, "secret")).toBeNull();
  expect(signatureRefusalOf(Buffer.from('{"entry":[] }'), signature, "secret")).toBe("wrong_signature");
  expect(signatureRefusalOf(body, signature, "another")).toBe("wrong_signature");
  expect(signatureRefusalOf(body, "sha256=00", "secret")).toBe("wrong_signature");
  expect(signatureRefusalOf(body, undefined, "secret")).toBe("unsigned");
  expect(signatureRefusalOf(body, signature, null)).toBe("unconfigured");
});

test("echoes the challenge only to the right token", () => {
  const query = { "hub.mode": "subscribe", "hub.verify_token": "token", "hub.challenge": "42" };
  expect(addressChallengeOf(query, "token")).toBe("42");
  expect(addressChallengeOf(query, "other")).toBeNull();
  expect(addressChallengeOf(query, null)).toBeNull();
  expect(addressChallengeOf({ ...query, "hub.mode": "unsubscribe" }, "token")).toBeNull();
  expect(addressChallengeOf({ ...query, "hub.verify_token": ["token"] }, "token")).toBeNull();
  expect(addressChallengeOf({ "hub.mode": "subscribe", "hub.verify_token": "token" }, "token")).toBeNull();
});
