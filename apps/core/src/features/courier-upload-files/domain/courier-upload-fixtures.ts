import type { DispatchDate } from "@shared/dispatch-date";
import type { CourierUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-order";

/** Builders for tests of the domain and the country formats. */
export const juan = { name: "Juan Pérez Rojas", phone: "987654321", document: "45678912" } as const;

export function homeUploadOrder(patch: Partial<Extract<CourierUploadOrder["destination"], { kind: "home" }>> = {}, order: Partial<CourierUploadOrder> = {}): CourierUploadOrder {
  return { recipient: juan, scheduledDispatchDate: null, ...order,
    destination: { kind: "home", address: "Av. Arequipa 123", reference: null, district: "Miraflores", province: "Lima", department: "Lima", ...patch } };
}

export function agencyUploadOrder(patch: Partial<Extract<CourierUploadOrder["destination"], { kind: "agency" }>> = {}, order: Partial<CourierUploadOrder> = {}): CourierUploadOrder {
  return { recipient: juan, scheduledDispatchDate: null, ...order,
    destination: { kind: "agency", agencyName: "Shalom Arequipa Centro", district: "Arequipa", province: "Arequipa", department: "Arequipa", ...patch } };
}

export function noDestinationUploadOrder(order: Partial<CourierUploadOrder> = {}): CourierUploadOrder {
  return { recipient: juan, scheduledDispatchDate: null, destination: { kind: "none" }, ...order };
}

export const dispatchDate = (value: string) => value as DispatchDate;
