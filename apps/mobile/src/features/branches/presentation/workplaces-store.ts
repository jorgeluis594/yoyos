import type { WorkplacesResponse } from "@shared/contracts/branches";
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
  let reading: Readonly<{ account: string; done: Promise<void> }> | null = null;

  const show = (account: string, state: WorkplacesState) => {
    held = { account, state };
    listeners.forEach((listener) => listener());
  };
  const snapshot = (account: string): WorkplacesState => held?.account === account ? held.state : loading;

  const fail = (account: string) => {
    if (snapshot(account).status !== "ready") show(account, { status: "failed" });
  };

  /** Reads again; callers meanwhile wait for the same answer. */
  function refresh(account: string): Promise<void> {
    if (reading?.account === account) return reading.done;
    if (snapshot(account).status !== "ready") show(account, loading);
    const request = { account, done: Promise.resolve() };
    reading = request;
    request.done = read().then((result) => {
      // Another account asked meanwhile: this answer is nobody's.
      if (reading !== request) return;
      reading = null;
      if (result.success) show(account, { status: "ready", workplaces: result.data });
      else fail(account);
    }, () => {
      if (reading !== request) return;
      reading = null;
      fail(account);
    });
    return request.done;
  }

  /** Forgets what was read and any answer on its way: a new session reads again, also for the same account. */
  function clear(): void {
    held = null;
    reading = null;
    listeners.forEach((listener) => listener());
  }

  return {
    snapshot,
    refresh,
    clear,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
