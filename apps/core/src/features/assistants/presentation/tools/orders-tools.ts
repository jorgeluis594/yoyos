import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { salesCalendarDay, salesMidnightUtc, nextCalendarDay } from "@shared/orders-date";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { RegisteredTool, ToolRun, ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import {
  maxCombination, maxDiscountedCombination, maxDiscountedProductName, maxProductName, maxRejectionReason, toAssistantDispatchEntry, toAssistantOrder, toAssistantOrderSummary,
  type AssistantDispatchEntry, type AssistantOrder, type AssistantOrderSummary, type Display, type DispatchStockState, type ProjectableOrder, type ProjectableReadiness, type ProjectionContext,
} from "@core/src/features/assistants/domain/order-projection";
import { day, page, unknownField } from "@core/src/features/assistants/presentation/tools/input-fields";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import {
  ambiguousCourierMessage, dispatchConflictMessage, dispatchSummaryLine, moreLine, noDispatchMatchesMessage, noDispatchMessage, noMatchesMessage, noOrderMessage, noOrdersMessage,
  noUnpaidMessage, orderReadFailureMessage, orderToolsInstructions, pendingReportsLine, readinessText, reversedRangeMessage, searchOrdersDescription, todayLine, undatedLine,
  unknownCourierMessage, unpaidSummaryLine, viewOrderDescription,
} from "@core/src/features/assistants/presentation/tools/orders-texts";

const pageSize = 20;
type Money = Readonly<{ amount: number; currency: string }>;
type Failure = ToolRunError;
type Read<T> = Promise<Result<T, Failure>>;

export type SearchOrdersQuery = Readonly<{
  page: number; search?: string; view?: "unpaid" | "paid"; excludeCancelled: boolean; deliveryStatus?: "pending" | "shipped" | "delivered"; courierId?: string;
  createdFrom?: Date; createdBefore?: Date; shippedFrom?: Date; shippedBefore?: Date;
  scheduled: Readonly<{ from?: string; through?: string; unscheduled: boolean }>;
}>;
type OrderPage = Readonly<{ items: readonly ProjectableOrder[]; page: number; total: number }>;
export type DispatchQueueRead = Readonly<{
  entries: readonly Readonly<{ group: "overdue" | "today"; order: ProjectableOrder; readiness: ProjectableReadiness }>[];
  page: number; total: number; summary: Readonly<{ overdue: number; overdueReady: number; today: number; todayReady: number }>; undatedPending: number;
}>;

/** What the order tools need of the orders feature; `src/composition/assistant-order-capabilities.ts` wires the composed operations. Refusals come back as tool errors. */
export type OrderToolsDependencies = Readonly<{
  clock: () => Date;
  link: (orderId: string) => string;
  listOrders: (query: SearchOrdersQuery, access: AssistantAccess) => Read<OrderPage>;
  hasAnyOrder: (access: AssistantAccess) => Read<boolean>;
  listCouriers: (access: AssistantAccess) => Read<readonly Readonly<{ id: string; name: string }>[]>;
  findOrder: (number: number, access: AssistantAccess) => Read<Readonly<{ order: ProjectableOrder; stock: DispatchStockState; readiness: ProjectableReadiness | null }>>;
  summarizeUnpaid: (query: SearchOrdersQuery, access: AssistantAccess) => Read<Readonly<{ count: number; withPendingReport: number; owed: readonly Money[] }>>;
  listDispatchQueue: (query: SearchOrdersQuery, today: string, access: AssistantAccess) => Read<DispatchQueueRead>;
}>;

const searchInput = z.strictObject({
  texto: z.string({ error: "texto debe ser un texto." }).trim().max(120, "texto admite como máximo 120 caracteres.").optional(),
  pago: z.enum(["por cobrar", "pagado"], { error: 'pago admite "por cobrar" o "pagado".' }).optional(),
  entrega: z.enum(["pendiente", "enviada", "entregada"], { error: 'entrega admite "pendiente", "enviada" o "entregada".' }).optional(),
  incluir_cancelados: z.boolean({ error: "incluir_cancelados debe ser true o false." }).default(false),
  courier: z.string({ error: "courier debe ser un texto." }).trim().min(1, "courier no puede estar vacío.").max(80, "courier admite como máximo 80 caracteres.").optional(),
  creado_desde: day.optional(), creado_hasta: day.optional(), despacho_programado_desde: day.optional(), despacho_programado_hasta: day.optional(),
  sin_fecha_de_despacho: z.boolean({ error: "sin_fecha_de_despacho debe ser true o false." }).optional(), despachado_desde: day.optional(), despachado_hasta: day.optional(),
  orden: z.enum(["recientes", "despacho"], { error: 'orden admite "recientes" o "despacho".' }).default("recientes"), pagina: page,
}, unknownField);
const viewInput = z.strictObject({ numero: z.string({ error: "Indica el número del pedido, por ejemplo 1001 o #1001." }).trim().regex(/^#?\d{1,9}$/, "Indica el número del pedido, por ejemplo 1001 o #1001.") }, unknownField);

const text = z.string();
const summarySchema = z.strictObject({
  numero: text, creado: text, cliente: text, origen: z.enum(["Desde el catálogo", "WhatsApp", "Venta manual", "Venta en tienda"]), total: text, recibido: text,
  estado_pago: z.enum(["Pagado", "Pago pendiente"]), por_cobrar: text.optional(), pago_por_revisar: z.literal(true).optional(), estado: z.enum(["Cancelado", "Completado"]).optional(),
  estado_entrega: z.enum(["Pendiente", "Enviada", "Entregada"]), modalidad: z.enum(["A domicilio", "Agencia", "Recojo en tienda", "Por definir"]),
  courier: text.optional(), despacho_programado: text.optional(), enlace: text,
}) satisfies z.ZodType<AssistantOrderSummary>;
const readinessSchema = z.strictObject({ listo: z.boolean(), texto: text });
const orderSchema = summarySchema.extend({
  despachado: text.optional(), entregado: text.optional(),
  productos: z.array(z.strictObject({ producto: text, combinacion: text.optional(), cantidad: z.number(), precio_unitario: text, subtotal: text, precio_mencionado: text.optional(),
    descuento: text.optional() })).readonly(),
  total_productos: text, descuento_del_pedido: text.optional(), entrega_cobrada: text.optional(), entrega_regalada: text.optional(), cargo_adicional: z.strictObject({ nombre: text, monto: text }).optional(), sobrepago: text.optional(),
  pagos: z.array(z.strictObject({
    estado: z.enum(["Confirmado", "Por revisar", "Rechazado", "Anulado"]), fecha: text, monto: text.optional(), metodo: text.optional(),
    con_comprobante: z.literal(true).optional(), motivo: text.optional(),
  })).readonly(),
  entrega: z.strictObject({
    modalidad: z.enum(["A domicilio", "Agencia", "Recojo en tienda", "Por definir"]), destino: text, courier: text.optional(), destinatario: text.optional(),
    telefono: text.optional(), punto_de_recojo: text.optional(),
  }),
  stock: z.enum(["Esperando stock", "Descontando stock"]).optional(), preparacion: readinessSchema.optional(),
}) satisfies z.ZodType<AssistantOrder>;
const dispatchEntrySchema = z.strictObject({
  grupo: z.enum(["Atrasados", "Para hoy"]), numero: text, cliente: text, modalidad: z.enum(["A domicilio", "Agencia", "Recojo en tienda", "Por definir"]), courier: text.optional(),
  punto_de_recojo: text.optional(), destino: text, despacho_programado: text, estado_pago: z.enum(["Pagado", "Pago pendiente"]), por_cobrar: text.optional(),
  pago_por_revisar: z.literal(true).optional(), preparacion: readinessSchema, enlace: text,
}) satisfies z.ZodType<AssistantDispatchEntry>;

const listFrame = { hoy: text, pagina: z.number(), total: z.number(), hay_mas: text.optional(), mensaje: text.optional() };
const searchOutput = z.strictObject({ ...listFrame, resumen: text.optional(), sin_fecha_de_despacho: text.optional(), pedidos: z.array(z.union([summarySchema, dispatchEntrySchema])) });
const orderOutput = orderSchema;

const invalid = (message: string): Failure => ({ code: "INVALID_INPUT", message });
const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

type CourierChoice = Result<string, Failure>;
function chooseCourier(name: string, couriers: readonly Readonly<{ id: string; name: string }>[]): CourierChoice {
  const wanted = normalize(name);
  const exact = couriers.filter((courier) => normalize(courier.name) === wanted);
  if (exact.length === 1) return ok(exact[0]!.id);
  const partial = exact.length > 1 ? exact : couriers.filter((courier) => normalize(courier.name).includes(wanted));
  if (partial.length === 1) return ok(partial[0]!.id);
  return err(invalid(partial.length === 0 ? unknownCourierMessage(name, couriers.map((courier) => courier.name)) : ambiguousCourierMessage(name, partial.map((courier) => courier.name))));
}

type Range = Result<Readonly<{ from?: string; through?: string }>, Failure>;
const rangeOf = (label: string, from: string | undefined, through: string | undefined): Range =>
  from !== undefined && through !== undefined && through < from ? err(invalid(reversedRangeMessage(label, from, through))) : ok({ from, through });
const startOf = (value: string | undefined) => (value === undefined ? undefined : new Date(salesMidnightUtc(value)));
const endOf = (value: string | undefined) => (value === undefined ? undefined : new Date(salesMidnightUtc(nextCalendarDay(value))));

const hasMore = (current: number, total: number) => (current * pageSize < total ? moreLine(current + 1) : undefined);
const withMore = (current: number, total: number) => { const more = hasMore(current, total); return more ? { hay_mas: more } : {}; };

type SearchInput = z.output<typeof searchInput>;
const deliveryStates = { pendiente: "pending", enviada: "shipped", entregada: "delivered" } as const;

/** Whether the agent narrowed the search: an empty answer to a narrowed search may still belong to a store with orders. */
const hasFilters = (input: SearchInput): boolean => input.texto !== undefined && input.texto !== "" || input.sin_fecha_de_despacho === true
  || [input.pago, input.entrega, input.courier, input.creado_desde, input.creado_hasta, input.despacho_programado_desde, input.despacho_programado_hasta,
    input.despachado_desde, input.despachado_hasta].some((value) => value !== undefined);

/** What `orden: despacho` cannot be asked with: it only lists pending orders scheduled today or earlier. */
function dispatchConflict(input: SearchInput, today: string): string | undefined {
  if (input.entrega !== undefined && input.entrega !== "pendiente") return `entrega «${input.entrega}»`;
  if (input.incluir_cancelados) return "incluir_cancelados";
  if (input.sin_fecha_de_despacho) return "sin_fecha_de_despacho";
  if (input.despachado_desde !== undefined || input.despachado_hasta !== undefined) return "despachado_desde ni despachado_hasta";
  if ([input.despacho_programado_desde, input.despacho_programado_hasta].some((value) => value !== undefined && value > today)) return "un despacho programado posterior a hoy";
  return undefined;
}

/** The dispatch order narrows the search to what is waiting to leave: pending delivery, scheduled today at the latest. */
const toDispatch = (input: SearchInput, today: string): SearchInput => ({ ...input, entrega: "pendiente", despacho_programado_hasta: input.despacho_programado_hasta ?? today });

function queryOf(input: SearchInput, courierId: string | undefined): SearchOrdersQuery {
  const createdFrom = startOf(input.creado_desde), createdBefore = endOf(input.creado_hasta);
  const shippedFrom = startOf(input.despachado_desde), shippedBefore = endOf(input.despachado_hasta);
  return {
    page: input.pagina, excludeCancelled: !input.incluir_cancelados,
    ...(input.texto ? { search: input.texto } : {}), ...(input.pago ? { view: input.pago === "pagado" ? "paid" as const : "unpaid" as const } : {}),
    ...(input.entrega ? { deliveryStatus: deliveryStates[input.entrega] } : {}), ...(courierId ? { courierId } : {}),
    ...(createdFrom ? { createdFrom } : {}), ...(createdBefore ? { createdBefore } : {}), ...(shippedFrom ? { shippedFrom } : {}), ...(shippedBefore ? { shippedBefore } : {}),
    scheduled: { ...(input.despacho_programado_desde ? { from: input.despacho_programado_desde } : {}), ...(input.despacho_programado_hasta ? { through: input.despacho_programado_hasta } : {}),
      unscheduled: input.sin_fecha_de_despacho === true },
  };
}

export type OrderToolsOptions = Readonly<{ display?: Display }>;

export function createOrderToolsModule(deps: OrderToolsDependencies, options: OrderToolsOptions = {}): ToolModule {
  const display = options.display ?? defaultDisplay;
  const context: ProjectionContext = { display, link: deps.link, readinessText };
  const today = () => display.day(salesCalendarDay(deps.clock()));

  /** The «por cobrar» summary covers every order the filters match, not the page; no line without a payment filter or without debt. */
  async function owedLine(input: SearchInput, query: SearchOrdersQuery, access: AssistantAccess): Read<string | undefined> {
    if (input.pago !== "por cobrar") return ok(undefined);
    const summary = await deps.summarizeUnpaid(query, access);
    if (!summary.success) return summary;
    const { count, owed, withPendingReport } = summary.data;
    if (count === 0) return ok(undefined);
    const reports = withPendingReport > 0 ? `. ${pendingReportsLine(withPendingReport)}` : "";
    return ok(`${unpaidSummaryLine(count, owed.map((money) => display.money(money)).join(" y "))}${reports}`);
  }

  async function listRecent(input: SearchInput, query: SearchOrdersQuery, access: AssistantAccess): Promise<ToolRun<z.output<typeof searchOutput>>> {
    const [owed, read] = await Promise.all([owedLine(input, query, access), deps.listOrders(query, access)]);
    if (!owed.success) return owed;
    if (!read.success) return read;
    const frame = { hoy: todayLine(today()), pagina: read.data.page, total: read.data.total };
    if (read.data.total === 0) {
      // «¿Quién me debe?» with nothing else asked has its own answer, whether or not the store has orders.
      if (input.pago === "por cobrar" && !hasFilters({ ...input, pago: undefined })) return ok({ output: { ...frame, mensaje: noUnpaidMessage, pedidos: [] }, empty: true });
      const any = hasFilters(input) ? await deps.hasAnyOrder(access) : ok(false);
      if (!any.success) return any;
      return ok({ output: { ...frame, mensaje: any.data ? noMatchesMessage : noOrdersMessage, pedidos: [] }, empty: true });
    }
    return ok({ output: { ...frame, ...(owed.data ? { resumen: owed.data } : {}), ...withMore(read.data.page, read.data.total),
      pedidos: read.data.items.map((order) => toAssistantOrderSummary(order, context)) }, empty: false });
  }

  async function listForDispatch(input: SearchInput, query: SearchOrdersQuery, day: string, access: AssistantAccess): Promise<ToolRun<z.output<typeof searchOutput>>> {
    const [owed, queue] = await Promise.all([owedLine(input, query, access), deps.listDispatchQueue(query, day, access)]);
    if (!owed.success) return owed;
    if (!queue.success) return queue;
    const { data } = queue;
    const frame = { hoy: todayLine(today()), pagina: data.page, total: data.total };
    const undated = data.undatedPending > 0 ? { sin_fecha_de_despacho: undatedLine(data.undatedPending) } : {};
    if (data.total === 0) {
      const narrowed = hasFilters({ ...input, entrega: undefined, despacho_programado_hasta: undefined });
      return ok({ output: { ...frame, mensaje: narrowed ? noDispatchMatchesMessage : noDispatchMessage, ...undated, pedidos: [] }, empty: true });
    }
    const summary = [dispatchSummaryLine(data.summary), owed.data].filter(Boolean).join(" ");
    return ok({ output: { ...frame, resumen: summary, ...withMore(data.page, data.total), ...undated,
      pedidos: data.entries.map((entry) => toAssistantDispatchEntry(entry.order, entry.group, entry.readiness, context)) }, empty: false });
  }

  const searchOrders: RegisteredTool<z.output<typeof searchInput>, z.output<typeof searchOutput>> = {
    name: "buscar_pedidos", title: "Buscar pedidos", description: searchOrdersDescription, inputSchema: searchInput, outputSchema: searchOutput,
    sampleOutputs: [sampleDispatchOutput(20), sampleSearchOutput(20, 1)],
    async run(input, access): Promise<ToolRun<z.output<typeof searchOutput>>> {
      const created = rangeOf("", input.creado_desde, input.creado_hasta);
      if (!created.success) return created;
      const scheduled = rangeOf("Despacho programado", input.despacho_programado_desde, input.despacho_programado_hasta);
      if (!scheduled.success) return scheduled;
      const shipped = rangeOf("Enviado", input.despachado_desde, input.despachado_hasta);
      if (!shipped.success) return shipped;
      if (input.sin_fecha_de_despacho && (input.despacho_programado_desde || input.despacho_programado_hasta)) {
        return err(invalid("sin_fecha_de_despacho no se combina con un rango de despacho programado."));
      }
      const day = salesCalendarDay(deps.clock());
      const forDispatch = input.orden === "despacho";
      const conflict = forDispatch ? dispatchConflict(input, day) : undefined;
      if (conflict) return err(invalid(dispatchConflictMessage(conflict)));
      let courierId: string | undefined;
      if (input.courier !== undefined) {
        const couriers = await deps.listCouriers(access);
        if (!couriers.success) return couriers;
        const chosen = chooseCourier(input.courier, couriers.data.toSorted((a, b) => a.name.localeCompare(b.name, "es")));
        if (!chosen.success) return chosen;
        courierId = chosen.data;
      }
      return forDispatch ? listForDispatch(input, queryOf(toDispatch(input, day), courierId), day, access) : listRecent(input, queryOf(input, courierId), access);
    },
  };

  const viewOrder: RegisteredTool<z.output<typeof viewInput>, z.output<typeof orderOutput>> = {
    name: "ver_pedido", title: "Ver pedido", description: viewOrderDescription, inputSchema: viewInput, outputSchema: orderOutput,
    sampleOutputs: [sampleOrderOutput(60, 10), sampleDiscountedOrderOutput(60, 10)],
    async run(input, access) {
      const number = Number(input.numero.replace("#", ""));
      const found = await deps.findOrder(number, access);
      if (!found.success) return found.error.code === "NOT_FOUND" ? err({ code: "NOT_FOUND", message: noOrderMessage(number) }) : found;
      return ok({ output: toAssistantOrder(found.data.order, found.data.stock, found.data.readiness, context), empty: false });
    },
  };

  return { scopes: ["orders:read"], access: "read", instructions: orderToolsInstructions, readFailureMessage: orderReadFailureMessage, tools: [searchOrders, viewOrder] };
}

// Sample outputs for the static validator: maximum-length texts, so the 24 KB budget is checked on realistic worst cases.
const long = (length: number, seed = "x") => seed.repeat(length).slice(0, length);
function sampleSummary(index: number): AssistantOrderSummary {
  return {
    numero: `#${1000 + index}`, creado: "30/10/2026", cliente: long(200, "Ana "), origen: "Desde el catálogo", total: "S/ 99,999,999.00", recibido: "S/ 99,999,999.00", estado_pago: "Pago pendiente",
    por_cobrar: "S/ 99,999,999.00", pago_por_revisar: true, estado: "Completado", estado_entrega: "Pendiente", modalidad: "Agencia", courier: long(80, "Olva "),
    despacho_programado: "30/10/2026", enlace: `https://app.yoyos.lat/orders/${"0123456789abcdef".repeat(2).slice(0, 8)}-0000-4000-8000-000000000000`,
  };
}
const owedSample = "12 pedidos, S/ 99,999,999.00 por cobrar. 12 tienen un pago por revisar";
function sampleSearchOutput(count: number, pageNumber: number): z.output<typeof searchOutput> {
  return { hoy: "Hoy es 30/10/2026", pagina: pageNumber, total: count + 1, hay_mas: "hay más: pide la página 2", resumen: owedSample, pedidos: Array.from({ length: count }, (_, index) => sampleSummary(index)) };
}
function sampleDispatchOutput(count: number): z.output<typeof searchOutput> {
  return {
    hoy: "Hoy es 30/10/2026", pagina: 1, total: count + 1, hay_mas: "hay más: pide la página 2", resumen: `${dispatchSummaryLine({ overdue: 99, overdueReady: 99, today: 99, todayReady: 99 })} ${owedSample}`,
    sin_fecha_de_despacho: undatedLine(9999),
    pedidos: Array.from({ length: count }, (_, index) => ({
      grupo: "Atrasados" as const, numero: `#${1000 + index}`, cliente: long(200, "Ana "), modalidad: "Agencia" as const, courier: long(80, "Olva "), destino: long(300, "Calle "),
      despacho_programado: "28/10/2026", estado_pago: "Pago pendiente" as const, por_cobrar: "S/ 99,999,999.00", pago_por_revisar: true as const,
      preparacion: { listo: false, texto: `Para enviar falta stock de ${long(120, "Camisa (M · Azul), ")} en el almacén ${long(60, "A")}.` }, enlace: sampleSummary(index).enlace,
    })),
  };
}
function sampleDiscountedOrderOutput(itemCount: number, paymentCount: number): z.output<typeof orderOutput> {
  const sample = sampleOrderOutput(itemCount, paymentCount);
  return {
    ...sample, descuento_del_pedido: "Descuento manual S/ 99,999,999.00: −S/ 99,999,999.00, ya restado en total_productos", entrega_regalada: "S/ 99,999,999.00",
    productos: sample.productos.map((item) => ({
      ...item, producto: long(maxDiscountedProductName, "Camisa "), combinacion: long(maxDiscountedCombination, "M · Azul "), descuento: "Manual S/ 99,999,999.00 c/u: −S/ 99,999,999.00",
    })),
  };
}
function sampleOrderOutput(itemCount: number, paymentCount: number): z.output<typeof orderOutput> {
  return {
    ...sampleSummary(1), despachado: "30/10/2026 10:42", entregado: "30/10/2026 10:42", total_productos: "S/ 99,999,999.00", entrega_cobrada: "S/ 99,999,999.00", sobrepago: "S/ 99,999,999.00",
    productos: Array.from({ length: itemCount }, () => ({
      producto: long(maxProductName, "Camisa "), combinacion: long(maxCombination, "M · Azul "), cantidad: 99999, precio_unitario: "S/ 99,999,999.00", subtotal: "S/ 99,999,999.00", precio_mencionado: "S/ 99,999,999.00 por 99999",
    })),
    pagos: Array.from({ length: paymentCount }, () => ({
      estado: "Rechazado" as const, fecha: "30/10/2026 10:42", monto: "S/ 99,999,999.00", metodo: long(40, "Banco "), con_comprobante: true as const, motivo: long(maxRejectionReason, "Monto incorrecto "),
    })),
    entrega: { modalidad: "Agencia", destino: long(400, "Agencia "), courier: long(80, "Olva "), destinatario: long(200, "Ana "), telefono: "termina en 789", punto_de_recojo: long(100) },
    stock: "Esperando stock", preparacion: { listo: false, texto: `Para enviar falta stock de ${long(300, "Camisa (M · Azul), ")} en el almacén ${long(60, "A")}.` },
  };
}
