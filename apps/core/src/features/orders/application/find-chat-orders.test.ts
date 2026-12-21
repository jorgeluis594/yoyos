import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { orderStateMachine } from "@core/src/features/orders/domain/order-state-machine";
import { findChatOrders, type FindChatOrdersDependencies } from "@core/src/features/orders/application/find-chat-orders";

const id = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}` as ChatMessageId;
const chat = "cccccccc-cccc-4ccc-8ccc-cccccccccccc" as ChatId;
const otherChat = "dddddddd-dddd-4ddd-8ddd-dddddddddddd" as ChatId;

function dependencies(overrides: Partial<FindChatOrdersDependencies> = {}): FindChatOrdersDependencies {
  return {
    findMessageChats: vi.fn(async () => ok(new Map([[id(1), chat]]))),
    findOrderMarks: vi.fn(async () => ok([])),
    findOrderInProgress: vi.fn(async () => ok(null)),
    ...overrides,
  };
}

describe("findChatOrders", () => {
  test("finds no marks and no order in progress when no id is a known message", async () => {
    const deps = dependencies({ findMessageChats: vi.fn(async () => ok(new Map())) });
    expect(await findChatOrders([id(1)], deps)).toEqual(ok({ marks: [], orderInProgress: null }));
    expect(deps.findOrderMarks).not.toHaveBeenCalled();
    expect(deps.findOrderInProgress).not.toHaveBeenCalled();
  });

  test("rejects message ids that belong to two chats", async () => {
    const deps = dependencies({ findMessageChats: vi.fn(async () => ok(new Map([[id(1), chat], [id(2), otherChat]]))) });
    const result = await findChatOrders([id(1), id(2)], deps);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(deps.findOrderMarks).not.toHaveBeenCalled();
  });

  test("rejects more than 100 message ids", async () => {
    const deps = dependencies();
    const result = await findChatOrders(Array.from({ length: 101 }, (_, index) => id(index)), deps);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(deps.findMessageChats).not.toHaveBeenCalled();
  });

  test("returns the payment summary of the order in progress", async () => {
    const order = { id: "o1", total: { amount: 124, currency: "PEN" }, payments: [] } as unknown as OrderAggregate;
    const summary = { status: "pending", paidAmount: { amount: 0, currency: "PEN" }, balanceDue: { amount: 124, currency: "PEN" }, overpaidAmount: { amount: 0, currency: "PEN" } } as const;
    vi.spyOn(orderStateMachine, "getPaymentSummary").mockReturnValueOnce(ok(summary));
    const result = await findChatOrders([id(1)], dependencies({ findOrderInProgress: vi.fn(async () => ok(order)) }));
    expect(result).toEqual(ok({ marks: [], orderInProgress: { order, payment: summary } }));
  });

  test("reports invalid stored data when the order's payment summary cannot be computed", async () => {
    const order = { id: "o1" } as unknown as OrderAggregate;
    vi.spyOn(orderStateMachine, "getPaymentSummary").mockReturnValueOnce(err({ code: "INVALID_ORDER", message: "bad" }));
    const result = await findChatOrders([id(1)], dependencies({ findOrderInProgress: vi.fn(async () => ok(order)) }));
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
  });
});
