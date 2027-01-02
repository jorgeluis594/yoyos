import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { saveFreeDelivery, type SaveFreeDeliveryDependencies, type SaveFreeDeliveryInput } from "@core/src/features/discounts/application/save-free-delivery";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";

const zones = [{ id: "centro", enabled: true }, { id: "callao", enabled: false }];
const input = (zoneIds: string[] | null, version: number | null = null): SaveFreeDeliveryInput => ({
  id: "d1", version, name: "Entrega gratis", minimum: 100, zones: zoneIds ? { kind: "some", zoneIds } : { kind: "all" }, startsOn: "2027-01-01", endsOn: null,
});

function store(stored: StoredFreeDelivery | null = null) {
  const written: StoredFreeDelivery[] = [];
  const deps: SaveFreeDeliveryDependencies = {
    transaction: (work) => work(),
    lockFreeDelivery: async () => ok(stored),
    readZones: async () => ok(zones),
    writeFreeDelivery: async (freeDelivery) => { written.push(freeDelivery); return ok(undefined); },
    currency: "PEN", today: () => "2027-01-01", now: () => new Date("2027-01-01T12:00:00Z"),
  };
  return { deps, written };
}

const storedOf = (zoneIds: string[]): StoredFreeDelivery => ({
  id: "d1", version: 1, name: "Entrega gratis", minimum: 100, currency: "PEN", zones: { kind: "some", zoneIds },
  startsOn: "2027-01-01", endsOn: null, switchedOff: false, createdAt: new Date("2026-12-01T00:00:00Z"),
});

test("refuses to create with a switched-off zone and names it", async () => {
  const { deps, written } = store();
  expect(await saveFreeDelivery(input(["centro", "callao"]), deps)).toMatchObject({ success: false, error: { code: "ZONES_SWITCHED_OFF", zoneIds: ["callao"] } });
  expect(written).toEqual([]);
});

test("creates for all zones whatever zones were checked before", async () => {
  const { deps } = store();
  expect(await saveFreeDelivery(input(null), deps)).toMatchObject({ success: true, data: { created: true, freeDelivery: { zones: { kind: "all" } } } });
});

test("edits a free delivery that already had a switched-off zone", async () => {
  const { deps } = store(storedOf(["callao"]));
  expect(await saveFreeDelivery(input(["callao"], 1), deps)).toMatchObject({ success: true, data: { created: false, freeDelivery: { version: 2 } } });
});

test("repeating a stored creation answers it although its zone was switched off since", async () => {
  const { deps, written } = store(storedOf(["callao"]));
  expect(await saveFreeDelivery(input(["callao"]), deps)).toMatchObject({ success: true, data: { created: false, freeDelivery: { version: 1 } } });
  expect(written).toEqual([]);
});
