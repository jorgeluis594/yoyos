const es = {
  inStoreSale: {
    title: "Venta en tienda", close: "Cerrar", search: "Busca por nombre o código", seller: "Vendedor",
    catalog: {
      categories: "Categorías", all: "Todos", stock: "{{stock}} en stock", soldOut: "Agotado", from: "Desde {{price}}",
      inSale_one: "{{count}} en la venta", inSale_other: "{{count}} en la venta", loading: "Cargando productos…",
      empty: "No hay productos para vender.", notFound: "No encontramos productos con «{{query}}».", failed: "No pudimos cargar los productos. Revisa tu conexión.", retry: "Reintentar",
    },
    options: { units: "Unidades en stock", missing: "No existe" },
    limits: {
      lines: "No se agregó {{name}}: una venta admite hasta {{max}} productos distintos.",
      quantity: "No se agregó {{name}}: ya tiene el máximo de {{max}} unidades.",
    },
    lines: {
      empty: "Toca o escanea un producto para agregarlo.", unitPrice: "{{price}} c/u", quantity: "Cantidad de {{name}}",
      less: "Quitar una unidad de {{name}}", more: "Agregar una unidad de {{name}}", remove: "Quitar {{name}}", removeShort: "Quitar",
      short_one: "Solo hay {{count}} disponible.", short_other: "Solo hay {{count}} disponibles.", unavailable: "{{name}} ya no está disponible.",
      total: "Total", charge: "Cobrar {{total}}", chargeSale: "Cobrar", products_one: "{{count}} producto", products_other: "{{count}} productos",
      sale: "Venta", view: "Ver venta", resolving: "Buscando códigos…", maxQuantity: "Máximo {{max}} unidades por producto.",
    },
    methods: {
      empty: "Agrega tus medios de cobro para vender en tienda.", configure: "Configúralos en la web, en Medios de cobro.",
      askAdmin: "Pídeselo a quien administra la tienda.",
    },
    customer: { label: "Cliente", general: "Público general", add: "Agregar cliente", change: "Cambiar" },
    leave: { title: "¿Descartar esta venta?", description: "Los productos de esta venta no se guardan.", discard: "Descartar venta", stay: "Seguir vendiendo" },
  },
};

const ptBR: typeof es = {
  inStoreSale: {
    title: "Venda na loja", close: "Fechar", search: "Busque por nome ou código", seller: "Vendedor",
    catalog: {
      categories: "Categorias", all: "Todos", stock: "{{stock}} em estoque", soldOut: "Esgotado", from: "A partir de {{price}}",
      inSale_one: "{{count}} na venda", inSale_other: "{{count}} na venda", loading: "Carregando produtos…",
      empty: "Não há produtos para vender.", notFound: "Não encontramos produtos com «{{query}}».", failed: "Não foi possível carregar os produtos. Verifique sua conexão.", retry: "Tentar novamente",
    },
    options: { units: "Unidades em estoque", missing: "Não existe" },
    limits: {
      lines: "{{name}} não foi adicionado: uma venda aceita até {{max}} produtos diferentes.",
      quantity: "{{name}} não foi adicionado: já tem o máximo de {{max}} unidades.",
    },
    lines: {
      empty: "Toque ou escaneie um produto para adicioná-lo.", unitPrice: "{{price}} cada", quantity: "Quantidade de {{name}}",
      less: "Remover uma unidade de {{name}}", more: "Adicionar uma unidade de {{name}}", remove: "Remover {{name}}", removeShort: "Remover",
      short_one: "Só há {{count}} disponível.", short_other: "Só há {{count}} disponíveis.", unavailable: "{{name}} não está mais disponível.",
      total: "Total", charge: "Cobrar {{total}}", chargeSale: "Cobrar", products_one: "{{count}} produto", products_other: "{{count}} produtos",
      sale: "Venda", view: "Ver venda", resolving: "Buscando códigos…", maxQuantity: "Máximo de {{max}} unidades por produto.",
    },
    methods: {
      empty: "Adicione seus meios de cobrança para vender na loja.", configure: "Configure-os na web, em Meios de cobrança.",
      askAdmin: "Peça a quem administra a loja.",
    },
    customer: { label: "Cliente", general: "Público geral", add: "Adicionar cliente", change: "Trocar" },
    leave: { title: "Descartar esta venda?", description: "Os produtos desta venda não são salvos.", discard: "Descartar venda", stay: "Continuar vendendo" },
  },
};

export const translations = { es, "pt-BR": ptBR } as const;
