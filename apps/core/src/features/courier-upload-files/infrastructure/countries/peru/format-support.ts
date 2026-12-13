import type { DispatchDate } from "@shared/dispatch-date";
import type { CourierUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-order";

/** File name shared by every Peru format: CargaMasiva_<Name>_<YYYY-MM-DD>.xlsx. */
export function bulkUploadFileName(name: string, today: DispatchDate): string {
  return `CargaMasiva_${name}_${today}.xlsx`;
}

export function homeDestination(order: CourierUploadOrder) {
  return order.destination.kind === "home" ? order.destination : null;
}

export function agencyDestination(order: CourierUploadOrder) {
  return order.destination.kind === "agency" ? order.destination : null;
}

/** Department and province of the place the package goes to: the home destination's or the agency's location. */
export function locationOf(order: CourierUploadOrder): Readonly<{ department: string; province: string }> | null {
  return order.destination.kind === "none" ? null : order.destination;
}
