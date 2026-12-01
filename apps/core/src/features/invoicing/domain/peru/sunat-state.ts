import type { SunatAnswer } from "@core/src/features/invoicing/domain/receipt";

export type SunatState =
  | Readonly<{ kind: "answer"; answer: SunatAnswer }>
  | Readonly<{ kind: "rejected"; description: string }>
  /** Leaves the receipt unchanged; the caller logs it. */
  | Readonly<{ kind: "unknown" }>;

/** Factpro's `tipo_estado`: 01 registrado, 03 enviado sin respuesta, 05 aceptado, 09 rechazado, 11 anulado, 13 por anular, 19 sin respuesta. */
export function sunatStateOf(tipoEstado: string, description: string): SunatState {
  switch (tipoEstado) {
    case "01": case "03": case "19": return { kind: "answer", answer: { kind: "pending", code: tipoEstado, description } };
    case "05": return { kind: "answer", answer: { kind: "accepted", code: "05", description } };
    case "11": case "13": return { kind: "answer", answer: { kind: "voided", code: tipoEstado, description } };
    case "09": return { kind: "rejected", description };
    default: return { kind: "unknown" };
  }
}
