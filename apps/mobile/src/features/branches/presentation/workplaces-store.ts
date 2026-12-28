import type { WorkplacesResponse } from "@shared/contracts/branches";
import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@/shared/application/transport-error";

export type WorkplacesState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "failed" }>
  | Readonly<{ status: "ready"; workplaces: WorkplacesResponse }>;

const loading: WorkplacesState = { status: "loading" };

/**
 * One answer of the person's places for every screen, instead of one request per screen. It is kept for one account: another
 * one never reads it. A refresh that fails keeps what was read.
 */
export function createWorkplacesStore(read: () => Promise<Result<WorkplacesResponse, TransportError>>) {
  const listeners = new Set<() => void>();
  let held: Readonly<{ account: string; state: WorkplacesState }> | null = null;
  let reading: Readonly<{ account: string; done: Promise<Result<WorkplacesResponse, TransportError>> }> | null = null;

  const show = (account: string, state: WorkplacesState) => {
    held = { account, state };
    listeners.forEach((listener) => listener());
  };
  const snapshot = (account: string): WorkplacesState => held?.account === account ? held.state : loading;

  const fail = (account: string) => {
    if (snapshot(account).status !== "ready") show(account, { status: "failed" });
  };

  /** Reads again and answers this read, failure included; callers meanwhile wait for the same answer. */
  function readNow(account: string): Promise<Result<WorkplacesResponse, TransportError>> {
    if (reading?.account === account) return reading.done;
    if (snapshot(account).status !== "ready") show(account, loading);
    const request: { account: string; done: Promise<Result<WorkplacesResponse, TransportError>> } = { account, done: undefined as never };
    reading = request;
    request.done = read().catch(() => err<TransportError>({ code: "NETWORK_ERROR", message: "Could not read the places" })).then((result) => {
      // Another account asked meanwhile: this answer is not shown.
      if (reading !== request) return result;
      reading = null;
      if (result.success) show(account, { status: "ready", workplaces: result.data });
      else fail(account);
      return result;
    });
    return request.done;
  }

  /** Reads again for the screens; a failure keeps what was read. */
  const refresh = (account: string): Promise<void> => readNow(account).then(() => undefined);

  /** Forgets what was read and any answer on its way: a new session reads again, also for the same account. */
  function clear(): void {
    held = null;
    reading = null;
    listeners.forEach((listener) => listener());
  }

  return {
    snapshot,
    refresh,
    readNow,
    clear,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
