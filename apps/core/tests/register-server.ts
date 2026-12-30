import { vi } from "vitest";
import type { CashRegisterAction, CashRegisterErrorJson } from "@core/src/features/cash-register/presentation/schemas";
import type { ClosedShiftJson, OpenShiftJson, RegisterStateJson } from "@shared/contracts/cash-register";

type Save<T> = Readonly<{ kind: "ok"; body: T }> | Readonly<{ kind: "refused"; error: CashRegisterErrorJson }> | Readonly<{ kind: "in_doubt" }>
  | Readonly<{ kind: "refused_access"; reason: "signed_out" }>;
type Input<K extends CashRegisterAction["intent"]> = Omit<Extract<CashRegisterAction, { intent: K }>, "intent">;
/** What `/cash-register/data` answers, one function per request. */
export type RegisterServer = Readonly<{
  /** `null`: the register cannot be read. */
  read: () => Promise<RegisterStateJson | null>;
  readShift: (shiftId: string) => Promise<Readonly<{ kind: "ok"; body: { shift: ClosedShiftJson } }> | Readonly<{ kind: "not_found" | "failed" }>>;
  open: (input: Input<"open">) => Promise<Save<{ shift: OpenShiftJson }>>;
  recordExpense: (input: Input<"expense">) => Promise<Save<{ expenseId: string }>>;
  voidExpense: (expenseId: string) => Promise<Save<{ expenseId: string }>>;
  close: (input: Input<"close">) => Promise<Save<{ shift: ClosedShiftJson }>>;
}>;

function respond(save: Save<unknown>): Response {
  if (save.kind === "ok") return Response.json(save.body);
  if (save.kind === "refused") return Response.json({ error: save.error }, { status: 409 });
  if (save.kind === "refused_access") return Response.json({ code: "UNAUTHENTICATED", error: "Signed out" }, { status: 401 });
  throw new TypeError("Failed to fetch");
}

export function serveRegister(server: RegisterServer) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") {
      const shiftId = new URL(String(input), "http://localhost").searchParams.get("shiftId");
      if (shiftId === null) { const state = await server.read(); return state ? Response.json(state) : Response.json(null, { status: 500 }); }
      const found = await server.readShift(shiftId);
      return found.kind === "ok" ? Response.json(found.body) : Response.json(null, { status: found.kind === "not_found" ? 404 : 500 });
    }
    const { intent, ...body } = JSON.parse(String(init.body));
    if (intent === "open") return respond(await server.open(body));
    if (intent === "expense") return respond(await server.recordExpense(body));
    if (intent === "close") return respond(await server.close(body));
    return respond(await server.voidExpense(body.expenseId));
  }));
}
