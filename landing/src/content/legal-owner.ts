import { privacyEmail } from "@shared/privacy-contact";

// Who answers for Yoyos in /privacidad and /terminos: a natural person, without RUC. The privacy email is shared with the
// account deletion page of core, not read from PUBLIC_CONTACT_EMAIL, so the legal pages never depend on an optional build
// variable.
export const legalOwner = {
  name: "Jorge Luis Gonzalez Ccallo",
  address: "Sector 1, Grupo 14, Mz. Q, Lt. 8, Villa El Salvador, Lima",
  privacyEmail,
} as const;
