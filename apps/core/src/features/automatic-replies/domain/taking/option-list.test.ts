import { describe, expect, test } from "vitest";
import { maxRowDescription, maxRowTitle, optionList, shownOffers } from "@core/src/features/automatic-replies/domain/taking/option-list";
import type { TakingOffer } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";

const offer = (name: string, changes: Partial<TakingOffer> = {}): TakingOffer => ({
  optionId: "option" as DeliveryOptionId, agencyId: name as DeliveryAgencyId, name, courier: "Shalom", address: "Av. Cayma 412",
  total: { amount: 43, currency: "PEN" }, atDestination: { amount: null, unpricedDelivery: false }, ...changes,
});
const labels = { other: "Otra agencia", total: ({ total }: TakingOffer) => (total ? "Total S/ 43.00" : "") };

describe("the rows of a list", () => {
  test("14 agencies give nine rows and «Otra agencia»", () => {
    const rows = optionList("reply", Array.from({ length: 14 }, (_, index) => offer(`Agencia ${index}`)), labels);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({ id: "reply:0", title: "Agencia 0", description: "Av. Cayma 412 · Total S/ 43.00" });
    expect(rows[9]).toEqual({ id: "reply:9", title: "Otra agencia", description: null });
  });

  test("the row of «Otra agencia» means no offer", () => {
    const offers = Array.from({ length: 14 }, (_, index) => offer(`Agencia ${index}`));
    expect(shownOffers(offers)).toHaveLength(9);
    expect(shownOffers(offers)[9]).toBeUndefined();
    expect(shownOffers(offers.slice(0, 10))).toHaveLength(10);
  });

  test("a long address is cut and the total is not", () => {
    const [row] = optionList("reply", [offer("Un nombre de agencia muy largo", { address: "Avenida ".repeat(20) })], labels);
    expect(row!.title.length).toBeLessThanOrEqual(maxRowTitle);
    expect(row!.description!.length).toBeLessThanOrEqual(maxRowDescription);
    expect(row!.description!.endsWith("… · Total S/ 43.00")).toBe(true);
  });

  test("two rows never read the same", () => {
    const rows = optionList("reply", [offer("Cayma"), offer("Cayma", { courier: "Olva" }), offer("Cayma"), offer("Cayma")], labels);
    expect(new Set(rows.map(({ title, description }) => `${title}|${description}`)).size).toBe(4);
    expect(rows[1]!.title).toBe("Cayma Olva");
  });

  test("a list that says no total keeps the address alone", () => {
    expect(optionList("reply", [offer("Cayma", { total: null })], labels)[0]!.description).toBe("Av. Cayma 412");
  });
});
