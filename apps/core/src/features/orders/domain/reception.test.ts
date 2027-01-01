import { describe, expect, it } from "vitest";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { decideReception, receptionOf, type Reception, type ReceptionOrder, type ReceptionOrders } from "@core/src/features/orders/domain/reception";

const order = (id: string, over: Partial<ReceptionOrder> = {}): ReceptionOrder => ({ id: id as OrderId, createdAt: new Date("2027-01-01T00:00:00Z"), sent: false, pickup: false, ...over });
const waiting = (orders: readonly ReceptionOrder[], recentlyDelivered = false): ReceptionOrders => ({ waiting: orders, recentlyDelivered });
const sent = order("a", { sent: true });
const pickup = order("a", { pickup: true });
const notSent = order("a");
const later = order("b", { sent: true, createdAt: new Date("2027-01-02T00:00:00Z") });

describe("decideReception", () => {
  it.each<[string, Reception, ReceptionOrders, unknown]>([
    ["says nothing of the order", "none", waiting([sent]), { kind: "nothing" }],
    ["with no order waiting", "received", waiting([]), { kind: "nothing" }],
    ["a problem", "received_with_problem", waiting([sent]), { kind: "doubt", orderId: "a", reason: "problem" }],
    ["not clear", "unsure", waiting([sent]), { kind: "doubt", orderId: "a", reason: "not_clear" }],
    ["not sent, with a recent delivery", "received", waiting([notSent], true), { kind: "nothing" }],
    ["several waiting", "received", waiting([sent, later]), { kind: "doubt", orderId: "b", reason: "several" }],
    ["sent, with a recent delivery", "received", waiting([sent], true), { kind: "doubt", orderId: "a", reason: "several" }],
    ["a pickup, with a recent delivery", "received", waiting([pickup], true), { kind: "doubt", orderId: "a", reason: "several" }],
    ["one sent", "received", waiting([sent]), { kind: "deliver", orderId: "a" }],
    ["one pickup", "received", waiting([pickup]), { kind: "deliver", orderId: "a" }],
    ["one not sent", "received", waiting([notSent]), { kind: "doubt", orderId: "a", reason: "not_sent" }],
  ])("follows each row of its table: %s", (_, reading, orders, expected) => {
    expect(decideReception(reading, orders)).toEqual(expected);
  });
});

it("two readings that disagree mark nothing", () => {
  expect(receptionOf({ said: "received", confirmed: false })).toBe("unsure");
  expect(receptionOf({ said: "received", confirmed: true })).toBe("received");
  expect(receptionOf({ said: "none", confirmed: null })).toBe("none");
});
