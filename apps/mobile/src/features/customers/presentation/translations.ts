export const translations = {
  es: {
    customerSheet: {
      searchLabel: "Buscar por documento o celular", idle: "Busca por documento o celular.", tooShort: "Escribe al menos 3 caracteres.",
      searching: "Buscando…", empty: "No hay clientes con «{{text}}». Busca por documento o celular.", error: "No se pudo buscar. Revisa tu conexión.",
      retry: "Reintentar", truncated: "Mostrando los primeros 20. Escribe más para afinar.", noCustomers: "Todavía no tienes clientes. Se crean solos con cada venta.",
      newCustomer: "Nuevo cliente", changeCustomer: "Cambiar cliente", completeCustomer: "Completar cliente", back: "Volver a buscar",
      useCustomer: "Usar cliente", useExisting: "Usar {{name}}", existsByPhone: "Ya existe {{name}} con ese celular.", existsByDocument: "Ya existe {{name}} con ese documento.",
      rowLabel: "{{name}}, {{identifiers}}", documentIdentifier: "{{type}} {{number}}", phoneIdentifier: "celular {{phone}}",
      documentLabel: "Documento (opcional)", documentType: "Tipo de documento", documentNumber: "Número", documentInvalid: "Revisa el número de documento.",
      documentTypes: { national_id: "DNI", foreign_id: "Carné de extranjería", passport: "Pasaporte" },
      billingTypes: { national_id: "DNI", foreign_id: "Carné de extranjería", passport: "Pasaporte", tax_id: "RUC" },
      billing: "Facturación: {{document}} · {{name}}", newBadge: "Nuevo cliente", currentData: "Datos actuales del cliente: {{name}} · {{phone}}", noPhone: "sin celular",
      checking: "Revisando…",
    },
  },
  "pt-BR": {
    customerSheet: {
      searchLabel: "Buscar por documento ou celular", idle: "Busque por documento ou celular.", tooShort: "Digite pelo menos 3 caracteres.",
      searching: "Buscando…", empty: "Não há clientes com «{{text}}». Busque por documento ou celular.", error: "Não foi possível buscar. Verifique sua conexão.",
      retry: "Tentar de novo", truncated: "Mostrando os primeiros 20. Digite mais para refinar.", noCustomers: "Você ainda não tem clientes. Eles são criados a cada venda.",
      newCustomer: "Novo cliente", changeCustomer: "Trocar cliente", completeCustomer: "Completar cliente", back: "Voltar a buscar",
      useCustomer: "Usar cliente", useExisting: "Usar {{name}}", existsByPhone: "Já existe {{name}} com esse celular.", existsByDocument: "Já existe {{name}} com esse documento.",
      rowLabel: "{{name}}, {{identifiers}}", documentIdentifier: "{{type}} {{number}}", phoneIdentifier: "celular {{phone}}",
      documentLabel: "Documento (opcional)", documentType: "Tipo de documento", documentNumber: "Número", documentInvalid: "Confira o número do documento.",
      documentTypes: { national_id: "DNI", foreign_id: "Carteira de estrangeiro", passport: "Passaporte" },
      billingTypes: { national_id: "DNI", foreign_id: "Carteira de estrangeiro", passport: "Passaporte", tax_id: "RUC" },
      billing: "Faturamento: {{document}} · {{name}}", newBadge: "Novo cliente", currentData: "Dados atuais do cliente: {{name}} · {{phone}}", noPhone: "sem celular",
      checking: "Verificando…",
    },
  },
} as const;
