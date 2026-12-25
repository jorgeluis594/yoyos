/** The texts of the pieces the checkout and the order share (`dispatchDay.*` and `agencyList.*`). */
export const dispatchDayTextsEs = {
  label: "Día de despacho", none: "Sin día", arrival: "Llega aproximadamente el {{date}}",
} as const;
export const agencyListTextsEs = {
  label: "Agencia de destino",
  province: "No hay agencias en {{district}}. Estas son las de la provincia de {{province}}.",
  department: "No hay agencias en {{district}}. Estas son las del departamento de {{department}}.",
  search_one: "Buscar entre {{count}} agencia", search_other: "Buscar entre {{count}} agencias",
  noMatches: "Ninguna agencia coincide. Prueba con otro nombre o distrito.",
} as const;
export const dispatchDayTextsPt = {
  label: "Dia de despacho", none: "Sem dia", arrival: "Chega aproximadamente {{date}}",
} as const;
export const agencyListTextsPt = {
  label: "Agência de destino",
  province: "Não há agências em {{district}}. Estas são as da província de {{province}}.",
  department: "Não há agências em {{district}}. Estas são as do departamento de {{department}}.",
  search_one: "Buscar entre {{count}} agência", search_other: "Buscar entre {{count}} agências",
  noMatches: "Nenhuma agência corresponde. Tente outro nome ou distrito.",
} as const;
