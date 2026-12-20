import type { CapturedNotification } from "@mobile/features/payment-reader/domain/read-payment";

/**
 * The Yape and Interbank Plin fixtures follow the real notifications (title and text, invented
 * names). The other Plin and old Yape texts are provisional and must be re-recorded before release; changing a
 * pattern touches only this country module.
 */
const base = { id: "11111111-1111-4111-8111-111111111111", postedAt: Date.UTC(2026, 11, 7, 15, 42) };

export const yapeReceived: CapturedNotification = {
  ...base,
  packageName: "com.bcp.innovacxion.yapeapp",
  title: "Confirmación de Pago",
  text: "Yape! Lucía Quispe Mamani te envió un pago por S/ 25",
};

/** The provisional Yape text of the product draft, which the real app does not send. */
export const yapeOldText: CapturedNotification = {
  ...base,
  packageName: "com.bcp.innovacxion.yapeapp",
  title: "Yape",
  text: "Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482",
};

export const plinInterbankReceived: CapturedNotification = {
  ...base,
  packageName: "pe.com.interbank.mobilebanking",
  title: "Interbank",
  text: "Rosa Elena Huamán Torres Cab te plineó S/20.00",
};

/** A non-payment notice of the Interbank app. */
export const interbankAtmOperation: CapturedNotification = {
  ...base,
  packageName: "pe.com.interbank.mobilebanking",
  title: "Interbank",
  text: "Realizaste una operación en cajero.",
};

export const plinWithoutCode: CapturedNotification = {
  ...base,
  packageName: "com.bcp.bank.bcp",
  title: "Plin",
  text: "Plin: Recibiste S/48.50 de Carlos Mend",
};

export const yapePromotional: CapturedNotification = {
  ...base,
  packageName: "com.bcp.innovacxion.yapeapp",
  title: "Yape",
  text: "¡Yapea y gana! Paga con Yape en tus tiendas favoritas y recibe S/10 de descuento.",
};

export const whatsappMessage: CapturedNotification = {
  ...base,
  packageName: "com.whatsapp",
  title: "Lucía Quispe",
  text: "Llegó tu Yape de S/25.00 de Lucía Quispe. Cód: 482",
};
