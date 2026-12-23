/** The texts of the in-store sale (`inStoreSale.*`). */
export const inStoreSaleTextsEs = {
  title: "Venta en tienda",
  register: { closed: "La caja se cerró. Ábrela para cobrar esta venta.", unavailable: "No pudimos revisar la caja.", retry: "Reintentar" },
  search: {
    label: "Escanea o busca por nombre o código", results: "Resultados", searching: "Buscando…",
    empty: "No encontramos productos con «{{query}}».", failed: "No pudimos buscar. Revisa tu conexión.", retry: "Reintentar",
    more: "Mostrando los primeros {{count}}. Escribe más para afinar la búsqueda.", stock: "Stock: {{stock}}", stockMany: "Stock: 99 o más",
  },
  scan: {
    unknownCode: "No existe un producto con el código {{code}}.", deactivated: "{{name}} está desactivado y no se vende.",
    failed: "No pudimos buscar el código {{code}}. Escanéalo de nuevo.",
    maxLines: "No se agregó {{name}}: una venta admite hasta {{max}} productos distintos.",
    maxQuantity: "No se agregó {{name}}: ya tiene el máximo de {{max}} unidades.",
    closeCharge: "Cierra el cobro para agregar productos.", closeWindow: "Cierra esta ventana para agregar productos.",
  },
  lines: {
    title: "Productos de la venta", empty: "Escanea un producto o búscalo para empezar.", unitPrice: "{{price}} c/u", quantity: "Cantidad de {{name}}",
    less: "Quitar una unidad de {{name}}", more: "Agregar una unidad de {{name}}", remove: "Quitar {{name}}",
    short_one: "Solo hay {{count}} disponible.", short_other: "Solo hay {{count}} disponibles.", unavailable: "{{name}} ya no está disponible.",
    total: "Total", charge: "Cobrar {{total}}", resolving: "Buscando códigos…", maxQuantity: "Máximo {{max}} unidades por producto.",
  },
  methods: {
    empty: "Agrega tus medios de cobro para vender en tienda.", noCash: "Para cobrar en efectivo, agrega Efectivo en Medios de cobro.",
    configure: "Configurar medios de cobro", askAdmin: "Pídeselo a quien administra la tienda.",
  },
  charge: {
    title: "Cobrar {{total}}", payment: "Pago", method: "Medio de cobro", selectMethod: "Elige un medio", amount: "Monto", received: "Recibido",
    change: "Vuelto: {{amount}}", addRow: "Agregar otro medio", removeRow: "Quitar este pago", missing: "Faltan {{amount}}", over: "Sobran {{amount}}",
    confirm: "Confirmar cobro", charging: "Cobrando…", close: "Cerrar",
    invalidAmount: "Escribe un importe mayor a 0 con hasta 2 decimales.", shortReceived: "Lo recibido no cubre {{amount}}.",
    loadingMethods: "Cargando medios de cobro…", methodsFailed: "No pudimos cargar los medios de cobro.", retryMethods: "Reintentar",
    verifying: "No sabemos si la venta se registró. Verificando…", unverified: "No sabemos si la venta se registró.", checkAgain: "Verificar de nuevo",
    notSent: "No se pudo cobrar. Revisa tu conexión e inténtalo de nuevo.",
  },
  refused: {
    notRecorded: "La venta no se registró. Cobra de nuevo.", totalChanged: "El total cambió a {{total}}. Revisa y cobra de nuevo.",
    stock: "No hay stock suficiente. Revisa la venta y cobra de nuevo.", variant: "Un producto ya no está disponible. Revisa la venta.",
    method: "Ese medio de cobro ya no existe. Elige otro.", seller: "{{name}} ya no está activo. Elige otro vendedor.",
    invalid: "No se pudo cobrar. Revisa los datos de la venta.",
  },
  ticket: {
    sale: "Venta #{{number}}", date: "Fecha", quantity: "Cant.", description: "Descripción", unitPrice: "P. unit.", amount: "Importe", total: "Total",
    notReceipt: "Este documento no es un comprobante de pago.", payments: "Pagos", attendedBy: "Atendido por {{name}}",
    kinds: { cash: "Efectivo", card: "Tarjeta", digital_wallet: "Billetera digital", bank_transfer: "Transferencia" },
  },
  done: { sale: "Venta #{{number}} cobrada.", change: "Vuelto: {{amount}}", view: "Ver pedido" },
  leave: {
    title: "¿Descartar esta venta?", description: "Los productos de esta venta no se guardan.", discard: "Descartar venta", stay: "Seguir vendiendo",
    doubtTitle: "No sabemos si la venta se registró", doubtDescription: "Si sales, revísalo en Ventas.", doubtLeave: "Salir", doubtStay: "Quedarme",
  },
};

export const inStoreSaleTextsPt: typeof inStoreSaleTextsEs = {
  title: "Venda na loja",
  register: { closed: "O caixa foi fechado. Abra-o para cobrar esta venda.", unavailable: "Não conseguimos consultar o caixa.", retry: "Tentar novamente" },
  search: {
    label: "Escaneie ou busque por nome ou código", results: "Resultados", searching: "Buscando…",
    empty: "Não encontramos produtos com «{{query}}».", failed: "Não foi possível buscar. Verifique sua conexão.", retry: "Tentar novamente",
    more: "Mostrando os primeiros {{count}}. Escreva mais para refinar a busca.", stock: "Estoque: {{stock}}", stockMany: "Estoque: 99 ou mais",
  },
  scan: {
    unknownCode: "Não existe um produto com o código {{code}}.", deactivated: "{{name}} está desativado e não é vendido.",
    failed: "Não conseguimos buscar o código {{code}}. Escaneie novamente.",
    maxLines: "{{name}} não foi adicionado: uma venda aceita até {{max}} produtos diferentes.",
    maxQuantity: "{{name}} não foi adicionado: já tem o máximo de {{max}} unidades.",
    closeCharge: "Feche a cobrança para adicionar produtos.", closeWindow: "Feche esta janela para adicionar produtos.",
  },
  lines: {
    title: "Produtos da venda", empty: "Escaneie um produto ou busque-o para começar.", unitPrice: "{{price}} cada", quantity: "Quantidade de {{name}}",
    less: "Remover uma unidade de {{name}}", more: "Adicionar uma unidade de {{name}}", remove: "Remover {{name}}",
    short_one: "Só há {{count}} disponível.", short_other: "Só há {{count}} disponíveis.", unavailable: "{{name}} não está mais disponível.",
    total: "Total", charge: "Cobrar {{total}}", resolving: "Buscando códigos…", maxQuantity: "Máximo de {{max}} unidades por produto.",
  },
  methods: {
    empty: "Adicione seus meios de cobrança para vender na loja.", noCash: "Para cobrar em dinheiro, adicione Dinheiro em Meios de cobrança.",
    configure: "Configurar meios de cobrança", askAdmin: "Peça a quem administra a loja.",
  },
  charge: {
    title: "Cobrar {{total}}", payment: "Pagamento", method: "Meio de cobrança", selectMethod: "Escolha um meio", amount: "Valor", received: "Recebido",
    change: "Troco: {{amount}}", addRow: "Adicionar outro meio", removeRow: "Remover este pagamento", missing: "Faltam {{amount}}", over: "Sobram {{amount}}",
    confirm: "Confirmar cobrança", charging: "Cobrando…", close: "Fechar",
    invalidAmount: "Digite um valor maior que 0 com até 2 casas decimais.", shortReceived: "O valor recebido não cobre {{amount}}.",
    loadingMethods: "Carregando meios de cobrança…", methodsFailed: "Não foi possível carregar os meios de cobrança.", retryMethods: "Tentar novamente",
    verifying: "Não sabemos se a venda foi registrada. Verificando…", unverified: "Não sabemos se a venda foi registrada.", checkAgain: "Verificar novamente",
    notSent: "Não foi possível cobrar. Verifique sua conexão e tente novamente.",
  },
  refused: {
    notRecorded: "A venda não foi registrada. Cobre novamente.", totalChanged: "O total mudou para {{total}}. Revise e cobre novamente.",
    stock: "Não há estoque suficiente. Revise a venda e cobre novamente.", variant: "Um produto não está mais disponível. Revise a venda.",
    method: "Esse meio de cobrança não existe mais. Escolha outro.", seller: "{{name}} não está mais ativo. Escolha outro vendedor.",
    invalid: "Não foi possível cobrar. Revise os dados da venda.",
  },
  ticket: {
    sale: "Venda #{{number}}", date: "Data", quantity: "Qtd.", description: "Descrição", unitPrice: "P. unit.", amount: "Valor", total: "Total",
    notReceipt: "Este documento não é um comprovante de pagamento.", payments: "Pagamentos", attendedBy: "Atendido por {{name}}",
    kinds: { cash: "Dinheiro", card: "Cartão", digital_wallet: "Carteira digital", bank_transfer: "Transferência" },
  },
  done: { sale: "Venda #{{number}} cobrada.", change: "Troco: {{amount}}", view: "Ver pedido" },
  leave: {
    title: "Descartar esta venda?", description: "Os produtos desta venda não são salvos.", discard: "Descartar venda", stay: "Continuar vendendo",
    doubtTitle: "Não sabemos se a venda foi registrada", doubtDescription: "Se sair, confira em Vendas.", doubtLeave: "Sair", doubtStay: "Ficar",
  },
};
