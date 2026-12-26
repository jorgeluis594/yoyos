import type { PlaceRefusal } from "@core/src/features/assistants/domain/places";

// The texts of branches and warehouses. Impersonal, factual voice; remedies as plain instructions.

export const branchParameter = "sucursal: solo si la tienda usa sucursales. El nombre de una sucursal, sin distinguir mayúsculas ni tildes: la respuesta cuenta solo las ventas de esa sucursal; sin ella, las de toda la tienda. Si el nombre no existe, la respuesta lista las sucursales.";

export function branchRefusalMessage(refusal: PlaceRefusal): string {
  switch (refusal.kind) {
    case "not_used": return "Esta tienda no usa sucursales: quita sucursal y vuelve a llamar.";
    case "unknown": return `La tienda no tiene la sucursal "${refusal.written}". Sucursales: ${refusal.names.join(", ")}.`;
    case "required": return `Indica la sucursal. Sucursales: ${refusal.names.join(", ")}.`;
  }
}

/** `closing` says that nothing was written, in the words of the tool. */
export function warehouseRefusalMessage(refusal: PlaceRefusal, closing: string): string {
  switch (refusal.kind) {
    case "not_used": return `Esta tienda no usa almacenes: quita almacen y vuelve a llamar. ${closing}`;
    case "unknown": return `La tienda no tiene el almacén "${refusal.written}". Almacenes: ${refusal.names.join(", ")}. ${closing}`;
    case "required": return `La tienda tiene varios almacenes: indica almacen. Almacenes: ${refusal.names.join(", ")}. ${closing}`;
  }
}
