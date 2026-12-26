import { describe, expect, test } from "vitest";
import { findBranch, initialWarehouse, writtenWarehouse, type StorePlaces } from "@core/src/features/assistants/domain/places";

const principal = { id: "w1", name: "Principal" }, surco = { id: "w2", name: "Surco" };
const miraflores = { id: "b2", name: "Miraflóres", isMain: false, warehouse: surco };
const off: StorePlaces = { enabled: false, mainWarehouse: principal };
const on: StorePlaces = { enabled: true, mainWarehouse: principal, warehouses: [principal, surco], branches: [{ id: "b1", name: "Principal", isMain: true, warehouse: principal }, miraflores] };

describe("the places the assistant names", () => {
  test("finds a branch whatever its case and accents, and lists the branches when it does not exist", () => {
    expect(findBranch("miraflores", on)).toEqual({ ok: true, place: miraflores });
    expect(findBranch("Gamarra", on)).toEqual({ ok: false, refusal: { kind: "unknown", written: "Gamarra", names: ["Principal", "Miraflóres"] } });
    expect(findBranch("Miraflores", off)).toEqual({ ok: false, refusal: { kind: "not_used" } });
  });

  test("writes a count in the only warehouse, and in none when there are several and none is named", () => {
    expect(writtenWarehouse(undefined, on)).toEqual({ ok: false, refusal: { kind: "required", names: ["Principal", "Surco"] } });
    expect(writtenWarehouse("surco", on)).toEqual({ ok: true, place: surco });
    expect(writtenWarehouse(undefined, { ...on, warehouses: [surco] })).toEqual({ ok: true, place: surco });
    expect(writtenWarehouse(undefined, off)).toEqual({ ok: true, place: principal });
    expect(writtenWarehouse("Principal", off)).toEqual({ ok: false, refusal: { kind: "not_used" } });
  });

  test("puts the initial stock of a new product in the main branch's warehouse when none is named", () => {
    expect(initialWarehouse(undefined, on)).toEqual({ ok: true, place: principal });
    expect(initialWarehouse("Surco", on)).toEqual({ ok: true, place: surco });
    expect(initialWarehouse("Gamarra", on)).toMatchObject({ ok: false, refusal: { kind: "unknown", written: "Gamarra" } });
    expect(initialWarehouse("Surco", off)).toEqual({ ok: false, refusal: { kind: "not_used" } });
  });
});
