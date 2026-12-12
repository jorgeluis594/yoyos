import { splitPhone } from "@shared/phone";

/** An international phone as people read it: «+51 977 909 427». Any other text stays as it is. */
export function spacedPhone(phone: string): string {
  const parts = splitPhone(phone);
  if (!parts || parts.national === "") return phone;
  const digits = phone.replace(/\D/g, "");
  const dial = digits.slice(0, digits.length - parts.national.length);
  return `+${dial} ${(parts.national.match(/\d{1,3}/g) ?? []).join(" ")}`;
}
