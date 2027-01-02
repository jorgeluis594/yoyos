import type { CourierVoucherReader } from "@core/src/features/orders/domain/shipment-voucher";

/** The couriers whose vouchers are read here. None yet: a reader is written from real vouchers, never from an assumed layout. */
export const peruVoucherReaders: readonly CourierVoucherReader[] = [];
