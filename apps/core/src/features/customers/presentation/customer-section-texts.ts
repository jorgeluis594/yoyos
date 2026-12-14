/** The seller texts of the «Clientes» section (`customersSection.*`). One block per screen: `list` here; the detail adds its own block. */
export const customerSectionTextsEs = {
  list: {
    title: "Clientes", caption: "Todos los clientes",
    search: "Buscar por nombre, documento o celular", searchShort: "Buscar por nombre, documento o cel.", searchSubmit: "Buscar clientes",
    tooShort: "Escribe al menos 3 caracteres.",
    columns: { customer: "Cliente", document: "Documento", phone: "Celular", lastOrder: "Último pedido" },
    documents: { national_id: "DNI", foreign_id: "CE", passport: "Pasaporte" },
    noDocument: "Sin documento", noPhone: "Sin celular", noOrders: "Sin pedidos",
    empty: "Todavía no tienes clientes. Se crean solos con cada venta.", goSales: "Ir a ventas",
    noMatches: "No hay clientes con «{{search}}».", showAll: "Ver todos los clientes",
    loadError: "No se pudieron cargar los clientes.", retry: "Reintentar",
    invalidAddress: "La búsqueda o la página de la dirección no son válidas.",
  },
} as const;

export const customerSectionTextsPt = {
  list: {
    title: "Clientes", caption: "Todos os clientes",
    search: "Buscar por nome, documento ou celular", searchShort: "Buscar por nome, documento ou cel.", searchSubmit: "Buscar clientes",
    tooShort: "Digite pelo menos 3 caracteres.",
    columns: { customer: "Cliente", document: "Documento", phone: "Celular", lastOrder: "Último pedido" },
    documents: { national_id: "DNI", foreign_id: "CE", passport: "Passaporte" },
    noDocument: "Sem documento", noPhone: "Sem celular", noOrders: "Sem pedidos",
    empty: "Você ainda não tem clientes. Eles são criados sozinhos a cada venda.", goSales: "Ir para vendas",
    noMatches: "Não há clientes com «{{search}}».", showAll: "Ver todos os clientes",
    loadError: "Não foi possível carregar os clientes.", retry: "Tentar novamente",
    invalidAddress: "A busca ou a página do endereço não são válidas.",
  },
} as const;
