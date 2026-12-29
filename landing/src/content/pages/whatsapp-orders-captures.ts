import buyerLink from "@landing/src/assets/screenshots/buyer-link.png";
import ordersList from "@landing/src/assets/screenshots/orders-list.png";
import type { ScreenshotSlot } from "@landing/src/content/sections/screenshot-slot";

// Real screens of the app on a local test store with invented customers.
export const orderListCapture: ScreenshotSlot = {
  kind: "image",
  image: ordersList,
  aspectRatio: "780/2116",
  alt: "Lista de pedidos en Yoyos en el celular, con filtros Por cobrar y Por entregar y pedidos marcados como Pagado, Falta S/ 70.00, Por cobrar y Enviado",
};

export const buyerLinkCapture: ScreenshotSlot = {
  kind: "image",
  image: buyerLink,
  aspectRatio: "780/1586",
  alt: "Link del pedido en el celular del cliente: elige Entrega a domicilio, Envío a agencia o Recojo en tienda, su distrito y la agencia Shalom u Olva",
};
