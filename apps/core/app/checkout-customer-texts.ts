/** The checkout's personal document, «Necesito factura» and autocomplete texts, in the buyer's two languages. */
export const checkoutCustomerTextsEs = {
  documentTitle: "Documento (opcional)",
  documentType: "Tipo de documento",
  documentNumber: "Número",
  documentHint: "Opcional. Para tu boleta y para completar tus datos.",
  documentTypes: { national_id: "DNI", foreign_id: "Carné de extranjería", passport: "Pasaporte" },
  searching: "Buscando tus datos…",
  filledNote: "Completamos tus datos de tu última compra. Puedes corregirlos.",
  needInvoice: "Necesito factura",
  taxId: "RUC",
  businessName: "Razón social",
  fiscalAddress: "Dirección fiscal (opcional)",
  errors: {
    national_id: "El DNI tiene 8 dígitos.",
    foreign_id: "Usa solo letras y números, hasta 12.",
    passport: "Usa solo letras y números, hasta 12.",
    taxId: "El RUC tiene 11 dígitos y empieza con 1 o 2.",
    businessName: "Escribe la razón social.",
  },
};

export const checkoutCustomerTextsPt: typeof checkoutCustomerTextsEs = {
  documentTitle: "Documento (opcional)",
  documentType: "Tipo de documento",
  documentNumber: "Número",
  documentHint: "Opcional. Para o seu comprovante e para completar seus dados.",
  documentTypes: { national_id: "DNI", foreign_id: "Carteira de estrangeiro", passport: "Passaporte" },
  searching: "Buscando seus dados…",
  filledNote: "Completamos seus dados da sua última compra. Você pode corrigi-los.",
  needInvoice: "Preciso de fatura",
  taxId: "RUC",
  businessName: "Razão social",
  fiscalAddress: "Endereço fiscal (opcional)",
  errors: {
    national_id: "O DNI tem 8 dígitos.",
    foreign_id: "Use apenas letras e números, até 12.",
    passport: "Use apenas letras e números, até 12.",
    taxId: "O RUC tem 11 dígitos e começa com 1 ou 2.",
    businessName: "Escreva a razão social.",
  },
};
