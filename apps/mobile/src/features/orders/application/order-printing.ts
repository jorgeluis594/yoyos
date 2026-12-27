import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { AppError, Result } from "@shared/result";
import { classifyDispatchLabel } from "@shared/dispatch-label/build";
import type { DispatchLabel, DispatchLabelPreparation, DispatchLabelSender } from "@shared/dispatch-label/types";

export type PrepareDispatchLabelsDependencies<ReadError extends AppError> = Readonly<{
  /** Existing order detail endpoint; a failure is a read error, never missing data. */
  readOrder: (orderId: string) => Promise<Result<OrderAggregateResponse, ReadError>>;
  /** Effective sender of the label. Wired in `dispatchPrinting.senderFor`. */
  sender: DispatchLabelSender;
}>;

const readConcurrency = 4;

export async function prepareDispatchLabels<ReadError extends AppError>(
  orderIds: readonly string[], deps: PrepareDispatchLabelsDependencies<ReadError>,
): Promise<DispatchLabelPreparation<ReadError>[]> {
  const prepareOne = async (orderId: string): Promise<DispatchLabelPreparation<ReadError>> => {
    const read = await deps.readOrder(orderId);
    if (!read.success) return { status: "read-error", orderId, error: read.error };
    const classified = classifyDispatchLabel(read.data, deps.sender);
    return "label" in classified ? { status: "ready", orderId, label: classified.label } : { status: "excluded", orderId, exclusion: classified.exclusion };
  };
  const results: DispatchLabelPreparation<ReadError>[] = new Array(orderIds.length);
  let next = 0;
  const worker = async () => {
    for (let index = next++; index < orderIds.length; index = next++) results[index] = await prepareOne(orderIds[index]);
  };
  await Promise.all(Array.from({ length: Math.min(readConcurrency, orderIds.length) }, worker));
  return results;
}

type Prepared<ReadError> = DispatchLabelPreparation<ReadError>;
export type ReadyDispatchLabel = Extract<Prepared<unknown>, { status: "ready" }>;

/** Leaves out the labels that do not fit the paper of the chosen printer. With no printer (`null`) none is left out for space. */
export function applyDispatchFit<ReadError>(prepared: readonly Prepared<ReadError>[], fits: ((label: DispatchLabel) => boolean) | null): Readonly<{
  ready: readonly ReadyDispatchLabel[];
  excluded: readonly Exclude<Prepared<ReadError>, { status: "ready" }>[];
}> {
  const ready: ReadyDispatchLabel[] = [];
  const excluded: Exclude<Prepared<ReadError>, { status: "ready" }>[] = [];
  for (const result of prepared) {
    if (result.status !== "ready") excluded.push(result);
    else if (fits && !fits(result.label)) excluded.push({ status: "excluded", orderId: result.orderId, exclusion: { code: "LABEL_CONTENT_OVERFLOW" } });
    else ready.push(result);
  }
  return { ready, excluded };
}
