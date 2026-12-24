import { createInstance } from "i18next";
import resources from "@core/app/locales";
import type { ProjectableReadiness } from "@core/src/features/assistants/domain/order-projection";

const translations = createInstance();
void translations.init({ lng: "es", fallbackLng: "es", resources, initAsync: false, interpolation: { escapeValue: false } });
const t = translations.getFixedT("es", "translation");

/**
 * The readiness sentences are the ones the web shows next to «Marcar enviado» and «Marcar entregado» (`orderFulfillment` in `app/locales.ts`),
 * so the tool and the button never drift. `shortItems` are the names of the short items and `owed` the formatted balance.
 */
export function readinessText(readiness: ProjectableReadiness, shortItems: readonly string[], owed: string | null): string {
  if (readiness.kind === "ready") return readiness.operation === "ship" ? "Listo para enviar" : "Listo para entregar";
  if (readiness.kind === "delivery_unassigned") return "Entrega por definir: falta asignar la entrega.";
  const { reason, operation } = readiness;
  switch (reason.code) {
    case "SHIP_PAYMENT_REQUIRED": return `${t("orderFulfillment.SHIP_PAYMENT_REQUIRED")}${reason.pendingReport ? ` ${pendingReportSentence}` : ""}`;
    case "PAYMENT_REQUIRED": return [t("orderFulfillment.PAYMENT_REQUIRED"), owed ? `Por cobrar: ${owed}.` : "", reason.pendingReport ? pendingReportSentence : ""].filter(Boolean).join(" ");
    case "STOCK_WAITING": {
      const items = shortItems.join(", ");
      if (reason.warehouse === undefined) return t(`orderFulfillment.STOCK_WAITING_${operation}`, { items });
      return `Para ${operation === "ship" ? "enviar" : "entregar"} falta stock de ${items} en el almacén ${reason.warehouse}.`;
    }
  }
}

export const pendingReportSentence = "Tiene un pago por revisar.";
export const orderReadFailureMessage = "No pudimos leer tus pedidos en este momento. Inténtalo de nuevo en unos segundos.";
export const noOrderMessage = (number: number) => `No hay un pedido #${number} en tu tienda.`;
export const noMatchesMessage = "No hay pedidos con esos filtros.";
export const noOrdersMessage = "Tu tienda todavía no tiene pedidos.";
export const noUnpaidMessage = "No tienes pedidos por cobrar.";
export const noDispatchMessage = "No tienes pedidos para despachar hoy.";
export const noDispatchMatchesMessage = "No hay pedidos para despachar hoy con esos filtros.";
export const dispatchConflictMessage = (conflict: string) =>
  `orden «despacho» solo lista pedidos con entrega pendiente y despacho programado hasta hoy: no se combina con ${conflict}.`;
export const unknownCourierMessage = (name: string, couriers: readonly string[]) =>
  `Tu tienda no tiene el courier "${name}". Couriers: ${couriers.length === 0 ? "ninguno" : couriers.join(", ")}.`;
export const ambiguousCourierMessage = (name: string, matches: readonly string[]) =>
  `El courier "${name}" coincide con varios: ${matches.join(", ")}. Indica el nombre completo.`;
export const reversedRangeMessage = (field: string, from: string, to: string) =>
  `${field === "" ? "" : `${field}: `}La fecha final (${to}) es anterior a la inicial (${from}).`;
export const todayLine = (day: string) => `Hoy es ${day}`;
export const moreLine = (nextPage: number) => `hay más: pide la página ${nextPage}`;
export const undatedLine = (count: number) => `Además hay ${count} ${count === 1 ? "pedido pendiente" : "pedidos pendientes"} sin fecha de despacho.`;
export const unpaidSummaryLine = (count: number, owed: string) => `${count} ${count === 1 ? "pedido" : "pedidos"}, ${owed} por cobrar`;
export const pendingReportsLine = (count: number) => (count === 1 ? "1 tiene un pago por revisar" : `${count} tienen un pago por revisar`);
export const dispatchSummaryLine = (summary: Readonly<{ overdue: number; overdueReady: number; today: number; todayReady: number }>) => {
  const part = (label: string, total: number, ready: number) => `${label}: ${total}, ${ready} ${ready === 1 ? "listo" : "listos"}.`;
  return `${part("Atrasados", summary.overdue, summary.overdueReady)} ${part("Para hoy", summary.today, summary.todayReady)}`;
};

const dateFormat = "Usa el formato AAAA-MM-DD, por ejemplo 2026-10-30.";
export const dateFormatMessage = dateFormat;

export const orderToolsInstructions = [
  "Este conector lee los pedidos de una sola tienda, la que autorizó la conexión, y no puede cambiarlos.",
  "Si el dueño pide cambiar un pedido (cancelarlo, registrar un pago, marcarlo como enviado), dile que lo haga en Yoyos y dale el enlace del pedido que viene en cada resultado.",
  "Los montos, las fechas y los estados ya vienen listos para mostrar; no los recalcules.",
  "Los teléfonos y las direcciones de los clientes se ocultan a propósito: nunca digas que puedes obtenerlos.",
  "Si una llamada se rechaza por falta de autorización, pide al dueño que vuelva a conectar el conector desde la configuración de tu asistente; la dirección está en Yoyos → Ajustes → Asistentes de IA.",
  "Cuando repitas el motivo por el que un pedido no está listo, transmite su sentido sin convertirlo en una promesa, en el idioma del dueño; «Tiene un pago por revisar.» significa pedir al dueño que revise ese reporte en Yoyos (con el enlace del pedido), no que registre un pago.",
  "Cada lista indica «Hoy es …» en Lima: calcula los rangos relativos («la semana pasada») con esa fecha y no con tu reloj.",
].join(" ");

export const searchOrdersDescription = [
  "Busca y lista pedidos: los de un cliente, estado o fecha; «¿quién me debe?» o «¿cuánto me debe Carla?» (pago «por cobrar»); «¿qué despacho hoy?» o «¿qué preparo?» (orden «despacho»). Si conoces el número usa ver_pedido.",
  "Los filtros se combinan. texto: número o parte del nombre; no busca teléfonos, y con algún dígito busca solo por número (así, «Cliente que termina en 427» no se encuentra por nombre).",
  "pago «por cobrar» añade un resumen de todo lo filtrado, no solo la página: cantidad, total por cobrar y cuántos tienen un pago por revisar (no cuenta hasta confirmarlo). incluir_cancelados: false por defecto, se ignora cuando das pago.",
  "Fechas AAAA-MM-DD en hora de Lima, extremos incluidos. 20 por página, los más recientes primero.",
  "orden «despacho»: solo entrega pendiente con despacho programado hasta hoy, atrasados primero y listos antes que bloqueados; trae destino, preparación, resumen y cuántos pendientes no tienen fecha (se ven con sin_fecha_de_despacho).",
  "Nunca digas que un pedido bloqueado está listo. La preparación no reserva stock: varios listos con el mismo producto pueden no alcanzar. Sin ese orden no trae si está listo ni el destino (sí ver_pedido): no los adivines.",
].join(" ");

export const viewOrderDescription = [
  "Muestra todo lo de un pedido que el dueño nombra por su número («¿cómo va el #1042?», el cliente pregunta si salió su pedido). Si el dueño nombra a un cliente en vez de un número, usa primero buscar_pedidos.",
  "numero: «1042» o «#1042». Devuelve fechas, origen, cliente, cada producto con su combinación, cantidad y precios, los descuentos (cada uno con su valor y lo que rebajó) y la entrega regalada, totales, recibido y saldo, los pagos (estado, monto y método —el nombre del medio de cobro con que se registró, como «Yape Rosa» o «Efectivo», o «Billetera digital» o «Transferencia bancaria» en pagos antiguos— si está confirmado, fecha, motivo si fue rechazado; un comprobante se menciona como «con comprobante», nunca se envía), la entrega (modalidad, destinatario, teléfono terminado en tres dígitos y destino sin calle ni referencia), si espera o descuenta stock, si está lista para despachar mientras la entrega esté pendiente y el enlace.",
  "El descuento de cada producto ya está restado de su precio_unitario y de su subtotal.",
  "Un número desconocido o de otra tienda responde igual: «No hay un pedido #N en tu tienda.».",
].join(" ");

