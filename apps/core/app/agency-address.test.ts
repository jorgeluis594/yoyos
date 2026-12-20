import { expect, test } from "vitest";
import { splitAgencyAddress } from "@core/app/agency-address";

test("cuts the catalog address at «, REF.» keeping both parts as written", () => {
  expect(splitAgencyAddress("AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI, REF. A DOS CUADRAS DEL OVALO DE FEDERICO BASADRE Y SAENZ PEÑA"))
    .toEqual({ street: "AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI", reference: "A DOS CUADRAS DEL OVALO DE FEDERICO BASADRE Y SAENZ PEÑA" });
  expect(splitAgencyAddress("Jr. Grau 270, ref. junto a la agencia")).toEqual({ street: "Jr. Grau 270", reference: "junto a la agencia" });
});

test("keeps the whole address when it has no reference or the cut leaves an empty part", () => {
  expect(splitAgencyAddress("Av. Ejército 1020")).toEqual({ street: "Av. Ejército 1020", reference: null });
  expect(splitAgencyAddress("Av. Ejército 1020, REF. ")).toEqual({ street: "Av. Ejército 1020, REF. ", reference: null });
  expect(splitAgencyAddress("JR. REFORMA 12, LIMA")).toEqual({ street: "JR. REFORMA 12, LIMA", reference: null });
});
