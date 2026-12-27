const es = {
  inStoreSale: {
    title: "Venta en tienda", close: "Cerrar", search: "Busca por nombre o código", searchPlaceholder: "Nombre o código", seller: "Vendedor",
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
    register: { unavailable: "No pudimos revisar la caja.", closedMeanwhile: "La caja se cerró. Ábrela para cobrar esta venta.",
      state: { open: "Caja abierta", closed: "Caja cerrada", unknown: "Caja" } },
    review: "Tienes un cobro por revisar.",
    charge: {
      title: "Cobrar {{total}}", titleIn: "Cobrar en {{branch}}", method: "Medio de cobro", amount: "Monto", received: "Recibido", change: "Vuelto", exact: "Exacto", back: "Volver a la venta",
      addRow: "Agregar otro medio", removeRow: "Quitar este pago", missing: "Faltan {{amount}}", over: "Sobran {{amount}}", emptyAmount: "Escribe el monto de cada pago.",
      confirm: "Confirmar cobro", charging: "Cobrando…", issuing: "Emitiendo comprobante…", loading: "Cargando…",
      invalidAmount: "Escribe un importe mayor a 0 con hasta 2 decimales.", shortReceived: "Lo recibido no cubre {{amount}}.",
      loadingMethods: "Cargando medios de cobro…", methodsFailed: "No pudimos cargar los medios de cobro.",
      verifying: "No sabemos si la venta se registró. Verificando…", unverified: "No sabemos si la venta se registró.", checkAgain: "Verificar de nuevo",
      notSent: "No se pudo cobrar. Revisa tu conexión e inténtalo de nuevo.", cannotKeep: "No pudimos preparar el cobro en este teléfono. Inténtalo de nuevo.",
      earlierRecorded: "La venta anterior sí se registró: #{{number}}.",
    },
    refused: {
      notRecorded: "La venta no se registró. Cobra de nuevo.", totalChanged: "El total cambió a {{total}}. Revisa y cobra de nuevo.",
      stock: "No hay stock suficiente. Revisa la venta y cobra de nuevo.", variant: "Un producto ya no está disponible. Revisa la venta.",
      method: "Ese medio de cobro ya no existe. Elige otro.", seller: "{{name}} ya no está activo. Elige otro vendedor.", sellerBranch: "{{name}} no vende en esta sucursal. Elige otro vendedor.", invalid: "No se pudo cobrar. Revisa los datos de la venta.",
    },
    voucher: {
      label: "Comprobante", kinds: { sales_note: "Nota de venta", consumer: "Boleta", business: "Factura", none: "Sin comprobante" },
      completeData: "Para emitir boleta o factura, completa tus datos de facturación en la web.",
      askData: "Para emitir boleta o factura, pídele a quien administra la tienda que complete los datos de facturación.",
      incomplete: "Para emitir boleta o factura, completa tus datos de facturación.",
      unavailable: "La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.",
      failed: "No pudimos revisar los comprobantes.",
      documentType: "Tipo de documento", documentNumber: "Número de documento", name: "Nombre", taxId: "RUC", legalName: "Razón social", address: "Dirección fiscal (opcional)",
      documentTypes: { national_id: "DNI", foreign_id: "Carné de extranjería", passport: "Pasaporte" },
      errors: {
        required: "Completa este campo.", buyer_required: "Obligatorio para este monto.", incomplete: "Completa el documento y el nombre.",
        nationalId: "El DNI tiene 8 dígitos.", otherDocument: "Usa hasta 12 letras o números.", taxId: "El RUC tiene 11 dígitos y empieza con 1 o 2.", tooLong: "Es demasiado largo.",
      },
      issued: { sales_note: "Nota de venta emitida.", consumer: "Boleta emitida.", business: "Factura emitida." },
      issueFailed: {
        sales_note: "No se pudo emitir la nota de venta. Emítela desde la web, en el pedido.", consumer: "No se pudo emitir la boleta. Emítela desde la web, en el pedido.",
        business: "No se pudo emitir la factura. Emítela desde la web, en el pedido.",
      },
      issueUnknown: {
        sales_note: "No sabemos si se emitió la nota de venta. Revísala desde la web, en el pedido.", consumer: "No sabemos si se emitió la boleta. Revísala desde la web, en el pedido.",
        business: "No sabemos si se emitió la factura. Revísala desde la web, en el pedido.",
      },
    },
    done: { sale: "Venta #{{number}} cobrada", newSale: "Nueva venta", view: "Ver pedido" },
    methods: {
      empty: "Agrega tus medios de cobro para vender en tienda.", configure: "Configúralos en la web, en Medios de cobro.",
      askAdmin: "Pídeselo a quien administra la tienda.",
      noCash: "Para cobrar en efectivo, agrega Efectivo en Medios de cobro.", addOnWeb: "Hazlo desde la web.",
    },
    customer: { label: "Cliente", general: "Público general", add: "Agregar cliente", change: "Cambiar" },
    leave: { title: "¿Descartar esta venta?", description: "Los productos de esta venta no se guardan.", discard: "Descartar venta", stay: "Seguir vendiendo",
      doubtTitle: "No sabemos si la venta se registró", doubtDescription: "La revisaremos cuando vuelvas a Venta en tienda.", doubtLeave: "Salir", doubtStay: "Quedarme" },
  },
};

const ptBR: typeof es = {
  inStoreSale: {
    title: "Venda na loja", close: "Fechar", search: "Busque por nome ou código", searchPlaceholder: "Nome ou código", seller: "Vendedor",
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
    register: { unavailable: "Não conseguimos consultar o caixa.", closedMeanwhile: "O caixa foi fechado. Abra-o para cobrar esta venda.",
      state: { open: "Caixa aberto", closed: "Caixa fechado", unknown: "Caixa" } },
    review: "Você tem uma cobrança para revisar.",
    charge: {
      title: "Cobrar {{total}}", titleIn: "Cobrar em {{branch}}", method: "Meio de cobrança", amount: "Valor", received: "Recebido", change: "Troco", exact: "Exato", back: "Voltar para a venda",
      addRow: "Adicionar outro meio", removeRow: "Remover este pagamento", missing: "Faltam {{amount}}", over: "Sobram {{amount}}", emptyAmount: "Digite o valor de cada pagamento.",
      confirm: "Confirmar cobrança", charging: "Cobrando…", issuing: "Emitindo comprovante…", loading: "Carregando…",
      invalidAmount: "Digite um valor maior que 0 com até 2 casas decimais.", shortReceived: "O valor recebido não cobre {{amount}}.",
      loadingMethods: "Carregando meios de cobrança…", methodsFailed: "Não foi possível carregar os meios de cobrança.",
      verifying: "Não sabemos se a venda foi registrada. Verificando…", unverified: "Não sabemos se a venda foi registrada.", checkAgain: "Verificar novamente",
      notSent: "Não foi possível cobrar. Verifique sua conexão e tente novamente.", cannotKeep: "Não foi possível preparar a cobrança neste telefone. Tente novamente.",
      earlierRecorded: "A venda anterior foi registrada: #{{number}}.",
    },
    refused: {
      notRecorded: "A venda não foi registrada. Cobre novamente.", totalChanged: "O total mudou para {{total}}. Revise e cobre novamente.",
      stock: "Não há estoque suficiente. Revise a venda e cobre novamente.", variant: "Um produto não está mais disponível. Revise a venda.",
      method: "Esse meio de cobrança não existe mais. Escolha outro.", seller: "{{name}} não está mais ativo. Escolha outro vendedor.", sellerBranch: "{{name}} não vende nesta filial. Escolha outro vendedor.", invalid: "Não foi possível cobrar. Revise os dados da venda.",
    },
    voucher: {
      label: "Comprovante", kinds: { sales_note: "Nota de venda", consumer: "Boleta", business: "Fatura", none: "Sem comprovante" },
      completeData: "Para emitir boleta ou fatura, complete seus dados de faturamento na web.",
      askData: "Para emitir boleta ou fatura, peça a quem administra a loja que complete os dados de faturamento.",
      incomplete: "Para emitir boleta ou fatura, complete seus dados de faturamento.",
      unavailable: "O faturamento eletrônico não está disponível no momento. Escreva para nós para revisar.",
      failed: "Não conseguimos consultar os comprovantes.",
      documentType: "Tipo de documento", documentNumber: "Número do documento", name: "Nome", taxId: "RUC", legalName: "Razão social", address: "Endereço fiscal (opcional)",
      documentTypes: { national_id: "DNI", foreign_id: "Carteira de estrangeiro", passport: "Passaporte" },
      errors: {
        required: "Preencha este campo.", buyer_required: "Obrigatório para este valor.", incomplete: "Preencha o documento e o nome.",
        nationalId: "O DNI tem 8 dígitos.", otherDocument: "Use até 12 letras ou números.", taxId: "O RUC tem 11 dígitos e começa com 1 ou 2.", tooLong: "É longo demais.",
      },
      issued: { sales_note: "Nota de venda emitida.", consumer: "Boleta emitida.", business: "Fatura emitida." },
      issueFailed: {
        sales_note: "Não foi possível emitir a nota de venda. Emita pela web, no pedido.", consumer: "Não foi possível emitir a boleta. Emita pela web, no pedido.",
        business: "Não foi possível emitir a fatura. Emita pela web, no pedido.",
      },
      issueUnknown: {
        sales_note: "Não sabemos se a nota de venda foi emitida. Confira pela web, no pedido.", consumer: "Não sabemos se a boleta foi emitida. Confira pela web, no pedido.",
        business: "Não sabemos se a fatura foi emitida. Confira pela web, no pedido.",
      },
    },
    done: { sale: "Venda #{{number}} cobrada", newSale: "Nova venda", view: "Ver pedido" },
    methods: {
      empty: "Adicione seus meios de cobrança para vender na loja.", configure: "Configure-os na web, em Meios de cobrança.",
      askAdmin: "Peça a quem administra a loja.",
      noCash: "Para cobrar em dinheiro, adicione Dinheiro em Meios de cobrança.", addOnWeb: "Faça isso pela web.",
    },
    customer: { label: "Cliente", general: "Público geral", add: "Adicionar cliente", change: "Trocar" },
    leave: { title: "Descartar esta venda?", description: "Os produtos desta venda não são salvos.", discard: "Descartar venda", stay: "Continuar vendendo",
      doubtTitle: "Não sabemos se a venda foi registrada", doubtDescription: "Vamos verificá-la quando você voltar a Venda na loja.", doubtLeave: "Sair", doubtStay: "Ficar" },
  },
};

export const translations = { es, "pt-BR": ptBR } as const;
