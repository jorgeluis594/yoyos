/** The seller texts of the «Clientes» section (`customersSection.*`). Each page keeps its own block. */
export const customerSectionTextsEs = {
  detail: {
    list: "Clientes",
    data: {
      title: "Datos", name: "Nombre", document: "Documento", noDocument: "Sin documento", phone: "Celular", noPhone: "Sin celular",
      delivery: "Dirección de entrega", noDelivery: "Sin dirección de entrega", deliveryHint: "La última usada en un pedido con entrega a domicilio.",
      billing: "Datos de facturación", noBilling: "Sin datos de facturación", billingHint: "Los últimos usados en un pedido.",
    },
    orders: {
      heading: "Pedidos", title: "Pedidos · {{count}}", caption: "Pedidos del cliente", empty: "Este cliente todavía no tiene pedidos.",
      failed: "No se pudieron cargar los pedidos.", retry: "Reintentar", loading: "Cargando pedidos…", pages: "Páginas de pedidos",
      columns: { order: "Pedido", payment: "Pago", delivery: "Entrega", total: "Total" },
    },
    missing: "Este cliente no existe.", backToList: "Volver a clientes", loadError: "No se pudo cargar el cliente.", retry: "Reintentar",
  },
} as const;

export const customerSectionTextsPt = {
  detail: {
    list: "Clientes",
    data: {
      title: "Dados", name: "Nome", document: "Documento", noDocument: "Sem documento", phone: "Celular", noPhone: "Sem celular",
      delivery: "Endereço de entrega", noDelivery: "Sem endereço de entrega", deliveryHint: "O último usado em um pedido com entrega em domicílio.",
      billing: "Dados de faturamento", noBilling: "Sem dados de faturamento", billingHint: "Os últimos usados em um pedido.",
    },
    orders: {
      heading: "Pedidos", title: "Pedidos · {{count}}", caption: "Pedidos do cliente", empty: "Este cliente ainda não tem pedidos.",
      failed: "Não foi possível carregar os pedidos.", retry: "Tentar novamente", loading: "Carregando pedidos…", pages: "Páginas de pedidos",
      columns: { order: "Pedido", payment: "Pagamento", delivery: "Entrega", total: "Total" },
    },
    missing: "Este cliente não existe.", backToList: "Voltar para clientes", loadError: "Não foi possível carregar o cliente.", retry: "Tentar novamente",
  },
} as const;
