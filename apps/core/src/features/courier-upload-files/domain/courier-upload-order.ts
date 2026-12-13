import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** Neutral view of an order for any upload format. It hides the snapshot shapes and the buyer fallback from the country formats. */
export type CourierUploadOrder = Readonly<{
  recipient: Readonly<{ name: string | null; phone: string | null; document: string | null }>;
  destination:
    | Readonly<{ kind: "home"; address: string; reference: string | null; district: string; province: string; department: string }>
    | Readonly<{ kind: "agency"; agencyName: string; district: string; province: string; department: string }>
    | Readonly<{ kind: "none" }>;
  scheduledDispatchDate: DispatchDate | null;
}>;

/** A number stays numeric in the cell and a string stays text. */
export type CourierUploadCell = string | number;
export type CourierUploadFormat = Readonly<{
  /** Stable identifier, e.g. the courier code; never shown. */
  id: string;
  /** Name shown in the dialog. */
  name: string;
  sheetName: string;
  headers: readonly string[];
  /** The cells in the order of `headers`; `position` starts at 1 and counts only exported rows. */
  row: (order: CourierUploadOrder, position: number) => readonly CourierUploadCell[];
  fileName: (today: DispatchDate) => string;
}>;

export type SpreadsheetSheet = Readonly<{ name: string; headers: readonly string[]; rows: readonly (readonly CourierUploadCell[])[] }>;

function recipientOf(order: OrderAggregate): CourierUploadOrder["recipient"] {
  const snapshot = order.delivery;
  if (!snapshot) return { name: order.buyer?.name ?? null, phone: order.buyer?.phone ?? null, document: null };
  const { name, phone, identity } = snapshot.recipient;
  return { name, phone, document: identity.kind === "document" ? identity.document : null };
}

function destinationOf(order: OrderAggregate): CourierUploadOrder["destination"] {
  const snapshot = order.delivery;
  if (snapshot?.method === "home") {
    const { address, instructions, district, province, department } = snapshot.destination;
    return { kind: "home", address, reference: instructions, district, province, department };
  }
  if (snapshot?.method === "agency") {
    const { district, province, department } = snapshot.agency.location;
    return { kind: "agency", agencyName: snapshot.agency.name, district, province, department };
  }
  return { kind: "none" };
}

export function toCourierUploadOrder(order: OrderAggregate): CourierUploadOrder {
  return { recipient: recipientOf(order), destination: destinationOf(order), scheduledDispatchDate: order.scheduledDispatchDate };
}
