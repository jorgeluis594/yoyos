# Shalom shipment voucher: what waits for real vouchers

The decision, database, texts and screens are built and described in [message-to-order](../message-to-order.md#shipment-voucher); no courier has a reader, so no voucher is read and **Enviado** stays manual. The founder decided (2027-01-01) to go ahead without it and not to write a reader from an assumed layout.

## What completes it

1. About 10 real voucher photos, from the founder or a store. They never enter Git.
2. Write Shalom's reading function (a `VoucherReader`) in `apps/core/src/features/orders/infrastructure/countries/peru/shalom-voucher.ts`.
3. Add `{ courierCode: "shalom", read }` to `peruVoucherReaders` in `voucher-readers.ts`, and give the integration test without readers (`with no courier's reader…`) an explicit empty list.
4. Add its cases, with names and documents changed.

Assumption to check against the photos: the voucher prints the number, the date, the destination agency, and the name and document of who collects. If the document is not printed or is cut, the name with the agency decides; if neither can be read, this part waits.

Vouchers of other couriers (until a store asks), vouchers sent as PDF or by the buyer, and asking Shalom whether the package arrived are not part of it.

## Acceptance criteria

These are product criteria 12 to 16 of the feature.

- **12.** The seller sends the voucher of Pedido #1042, with the same DNI and agency: «Enviado», with «por el voucher de Shalom».
- **13.** The voucher has another DNI: nothing is marked and the seller is notified. A photo of a polo: nothing and no notice.
- **14.** Two orders of Carla for the same agency wait to be sent: the voucher marks neither and the seller is notified. If one was sent with that voucher, sending it again does not mark the other. If one was marked «Enviado» by hand yesterday, its voucher does not mark the other and the seller is notified; if the other was created after the voucher's date there is no notice; if the first was sent a month ago, the other is marked. A voucher whose number or date cannot be read marks nothing and the seller is notified.
- **15.** The voucher matches and the order has no confirmed payment: it is not marked and the notice says so.
- **16.** The buyer sends a photo of the voucher: nothing is marked.

Also: with the text of about 10 real vouchers, number, date, and document or name with agency are read; with 20 product photos and payment captures, none is a voucher. Then check the memory of the worker with ten voucher photos in a row.
