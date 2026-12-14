/** The seller texts of the «Clientes» section (`customersSection.*`). Each page keeps its own block: `list` and `detail`. */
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
  edit: {
    action: "Editar", actionLabel: "Editar datos del cliente", title: "Editar datos del cliente",
    hint: "Los pedidos y comprobantes ya emitidos conservan los datos con los que se hicieron.",
    name: "Nombre", phone: "Celular", document: "Documento", documentType: "Tipo de documento", number: "Número",
    save: "Guardar", saving: "Guardando…", cancel: "Cancelar", saved: "Cliente guardado.",
    phoneTaken: "Este celular ya es de {{name}}.", documentTaken: "Este documento ya es de {{name}}.",
    viewOwner: "Ver {{name}}", viewOwnerLabel: "Ver {{name}} (se abre en otra pestaña)",
    identifierRequired: "Escribe el documento o el celular.",
    changed: "Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.",
    notSaved: "No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.",
    doubt: "No sabemos si se guardó. Verificando…", missing: "Este cliente ya no existe.",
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
  edit: {
    action: "Editar", actionLabel: "Editar dados do cliente", title: "Editar dados do cliente",
    hint: "Os pedidos e comprovantes já emitidos mantêm os dados com os quais foram feitos.",
    name: "Nome", phone: "Celular", document: "Documento", documentType: "Tipo de documento", number: "Número",
    save: "Salvar", saving: "Salvando…", cancel: "Cancelar", saved: "Cliente salvo.",
    phoneTaken: "Este celular já é de {{name}}.", documentTaken: "Este documento já é de {{name}}.",
    viewOwner: "Ver {{name}}", viewOwnerLabel: "Ver {{name}} (abre em outra aba)",
    identifierRequired: "Digite o documento ou o celular.",
    changed: "Este cliente mudou enquanto você editava. Confira os dados atuais e salve de novo.",
    notSaved: "Não foi possível salvar o cliente. Confira sua conexão e tente novamente.",
    doubt: "Não sabemos se foi salvo. Verificando…", missing: "Este cliente já não existe.",
  },
} as const;
