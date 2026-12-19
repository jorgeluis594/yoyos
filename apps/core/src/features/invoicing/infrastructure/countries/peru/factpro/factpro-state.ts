import type { TaxAuthorityState } from "@core/src/features/invoicing/application/provider-outcomes";
import type { TaxAuthorityAnswer } from "@core/src/features/invoicing/domain/tax-submission";

/** The answer stored for a state code the table does not know: the document exists, so it stays pending (code 19, «sin respuesta») and the checks keep going. */
export function pendingWithoutAnswer(description: string): TaxAuthorityAnswer {
  return { kind: "pending", code: "19", description };
}

/** Factpro's `tipo_estado` (v3) and `state_type_id` (v2): 01 registrado, 03 enviado sin respuesta, 05 aceptado, 09 rechazado, 11 anulado, 13 por anular, 19 sin respuesta. */
export function taxAuthorityStateOf(tipoEstado: string, description: string): TaxAuthorityState {
  switch (tipoEstado) {
    case "01": case "03": case "19": return { kind: "answer", answer: { kind: "pending", code: tipoEstado, description } };
    case "05": return { kind: "answer", answer: { kind: "accepted", code: "05", description } };
    case "11": case "13": return { kind: "answer", answer: { kind: "voided", code: tipoEstado, description } };
    case "09": return { kind: "rejected", description };
    default: return { kind: "unknown", code: tipoEstado, fallback: pendingWithoutAnswer(description) };
  }
}
