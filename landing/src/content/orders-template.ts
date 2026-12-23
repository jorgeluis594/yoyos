/** Columns, lists and example rows of the free orders spreadsheet. The generator
    (assets-src/build-orders-template.mjs) and the preview of its page both read them, so they never drift apart. */
export const templateFile = {
  path: "/descargas/plantilla-control-de-pedidos-yoyos.xlsx",
  name: "plantilla-control-de-pedidos-yoyos.xlsx",
} as const;

export const templateColumns = [
  { key: "date", header: "Fecha", width: 12 },
  { key: "customer", header: "Cliente", width: 26 },
  { key: "product", header: "Producto", width: 30 },
  { key: "quantity", header: "Cantidad", width: 10 },
  { key: "unitPrice", header: "Precio unitario (S/)", width: 20 },
  { key: "total", header: "Total (S/)", width: 12 },
  { key: "advance", header: "Adelanto (S/)", width: 14 },
  { key: "method", header: "Método de pago", width: 17 },
  { key: "rest", header: "Pago del saldo (S/)", width: 20 },
  { key: "balance", header: "Saldo (S/)", width: 12 },
  { key: "courier", header: "Courier", width: 14 },
  { key: "destination", header: "Destino", width: 24 },
  { key: "status", header: "Estado", width: 13 },
  { key: "receipt", header: "Boleta", width: 10 },
  { key: "tracking", header: "Código de envío", width: 18 },
] as const;

export type TemplateColumnKey = (typeof templateColumns)[number]["key"];

export const paymentMethods = ["Yape", "Plin", "Efectivo", "Transferencia"] as const;
export const couriers = ["Shalom", "Olva", "Motorizado", "Recojo"] as const;
export const orderStatuses = ["Pendiente", "Empacado", "Enviado", "Entregado", "Anulado"] as const;
export const receiptStates = ["Sí", "No"] as const;

export type ExampleOrder = Readonly<{
  date: string;
  customer: string;
  product: string;
  quantity: number;
  unitPrice: number;
  advance: number;
  method: (typeof paymentMethods)[number];
  rest: number;
  courier: (typeof couriers)[number];
  destination: string;
  status: (typeof orderStatuses)[number];
  receipt: (typeof receiptStates)[number];
  tracking: string;
}>;

export const exampleOrders: readonly ExampleOrder[] = [
  { date: "2026-12-21", customer: "EJEMPLO Rosa", product: "Polo oversize negro, talla M", quantity: 2, unitPrice: 35, advance: 30, method: "Yape", rest: 40, courier: "Shalom", destination: "Trujillo (agencia)", status: "Entregado", receipt: "Sí", tracking: "EJEMPLO-001" },
  { date: "2026-12-22", customer: "EJEMPLO Carlos", product: "Zapatillas blancas, talla 40", quantity: 1, unitPrice: 120, advance: 50, method: "Plin", rest: 0, courier: "Olva", destination: "Arequipa (domicilio)", status: "Enviado", receipt: "No", tracking: "EJEMPLO-002" },
  { date: "2026-12-22", customer: "EJEMPLO Milagros", product: "Cartera marrón", quantity: 1, unitPrice: 65, advance: 65, method: "Transferencia", rest: 0, courier: "Motorizado", destination: "San Miguel, Lima", status: "Empacado", receipt: "Sí", tracking: "" },
  { date: "2026-12-23", customer: "EJEMPLO Lucía", product: "Aretes dorados", quantity: 3, unitPrice: 15, advance: 0, method: "Efectivo", rest: 0, courier: "Recojo", destination: "Recoge en tienda", status: "Pendiente", receipt: "No", tracking: "" },
  { date: "2026-12-23", customer: "EJEMPLO Diego", product: "Casaca jean, talla L", quantity: 1, unitPrice: 90, advance: 20, method: "Yape", rest: 0, courier: "Shalom", destination: "Cusco (agencia)", status: "Anulado", receipt: "No", tracking: "" },
];

/** The formulas of a row: total from quantity and price, balance from what was already paid. A cancelled order owes nothing. */
export const exampleTotal = (order: ExampleOrder): number => order.quantity * order.unitPrice;
export const exampleBalance = (order: ExampleOrder): number =>
  order.status === "Anulado" ? 0 : exampleTotal(order) - order.advance - order.rest;
