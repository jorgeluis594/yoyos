/** The seller texts of a saved order's view (`orderSaved.*`): header, «Pago», «Entrega», «Cliente» and **Editar cliente**. «Nueva venta» keeps `orderView.*`. */
export const orderSavedTextsEs = {
  header: {
    more: "Más acciones", printShort: "Rótulo", unsaved: "Cambios sin guardar", discard: "Descartar", info: "Datos del pedido",
    copyLink: "Copiar enlace", sendLink: "Enviar enlace", sendLinkLabel: "Enviar enlace por WhatsApp a {{phone}}", copied: "Enlace copiado.", copyFailed: "No se pudo copiar el enlace.", chooseStoreLink: "Elegir link de la tienda",
    generalPublic: "Público general", whatsappCustomer: "Cliente del chat de WhatsApp",
    from: { manual: "Registrado por el vendedor", catalog: "Desde el catálogo", whatsapp: "Desde WhatsApp", in_store: "Venta en tienda" },
    soldBy: "Vendido por {{name}}", chargedBy: "Cobrado por {{name}}", printTicket: "Imprimir ticket", ticketFailed: "No se pudo preparar el ticket. Inténtalo de nuevo.",
  },
  labels: {
    toCollect: "Por cobrar {{amount}}", review: "Pago por revisar", paid: "Pagado", pending: "Por entregar", shipped: "Enviado", delivered: "Entregado",
    completed: "Completado", cancelled: "Cancelado", name: "Estado del pedido: {{labels}}",
  },
  products: { unitPrice: "{{price}} c/u", unitPriceVariant: "{{variant}} · {{price}} c/u", quantity: "× {{quantity}}" },
  payment: {
    title: "Pago", due: "Falta {{amount}}", subtotal_one: "Subtotal · {{count}} unidad", subtotal_other: "Subtotal · {{count}} unidades",
    register: "Registrar pago", reported: "Pago reportado", reportedBy: "Enviado por el comprador · {{date}}", voided: "Pago anulado", rowMenu: "Más acciones del pago del {{date}}",
  },
  delivery: {
    edit: "Editar", done: "Listo", cancel: "Cancelar", modality: "Modalidad", address: "Dirección", instructions: "Indicaciones", receives: "Recibe",
    internalCost: "Costo interno", agency: "Agencia", dispatch: "Despacho", dispatchArrival: "{{day}} · llega aprox. {{arrival}}", pickupPoint: "Punto de recojo", undefined: "Entrega por definir", inStore: "Entregado en tienda", leavesFrom: "Sale del almacén {{warehouse}}", deductedFrom: "Stock descontado del almacén {{warehouse}}",
    method: { home: "Domicilio", agency: "Agencia", store: "Recojo en tienda" }, shippedOn: "Enviado el {{date}}.", shippedByVoucher: "Enviado el {{date}} · por el voucher de {{courier}}.",
    deliveredByMessage: "Entregado el {{date}} · por un mensaje del cliente.", deliveredToByMessage: "Entregado a <b>{{name}}</b> el {{date}} · por un mensaje del cliente.",
    needsPayment: { ship: "Se puede enviar cuando haya un pago confirmado.", deliver: "Se puede entregar cuando haya un pago confirmado." },
  },
  customer: {
    title: "Cliente", edit: "Editar", view: "Ver cliente", viewNamed: "Ver cliente {{name}}", billing: "Facturación", addBilling: "Agregar datos de facturación", saved: "Cliente guardado.",
    editTitle: "Editar cliente", billingTitle: "Datos de facturación", billingHint: "Opcional. Se usan al emitir la boleta o factura de este pedido.",
    documentType: "Documento", number: "Número", billingName: "Nombre o razón social", address: "Dirección fiscal (opcional)",
    documents: { national_id: "DNI", tax_id: "RUC", foreign_id: "Carné de extranjería", passport: "Pasaporte" },
    cancel: "Cancelar", save: "Guardar", saving: "Guardando…", addressTooLong: "Usa hasta 200 caracteres.",
    notSent: "No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.", doubt: "No sabemos si se guardó. Verificando…",
    changed: "Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.", failed: "No se pudo guardar el cliente.",
    cancelledMeanwhile: "El pedido está cancelado; no se guardaron los cambios.",
    current: "Datos actuales del cliente: {{data}}", assigned: "Pedido asignado a {{name}}.", phoneTaken: "Este celular ya es de {{name}}.", switchTo: "Cambiar a {{name}}",
    changeBack: "Volver al pedido",
    favorite: "Pago favorito", favoriteNone: "Sin pago favorito", favoriteGone: "Ese medio de pago ya no existe. Elige otro y guarda de nuevo.",
  },
} as const;

export const orderSavedTextsPt = {
  header: {
    more: "Mais ações", printShort: "Etiqueta", unsaved: "Alterações não salvas", discard: "Descartar", info: "Dados do pedido",
    copyLink: "Copiar link", sendLink: "Enviar link", sendLinkLabel: "Enviar link por WhatsApp para {{phone}}", copied: "Link copiado.", copyFailed: "Não foi possível copiar o link.", chooseStoreLink: "Escolher link da loja",
    generalPublic: "Público geral", whatsappCustomer: "Cliente do chat do WhatsApp",
    from: { manual: "Registrado pelo vendedor", catalog: "Pelo catálogo", whatsapp: "Pelo WhatsApp", in_store: "Venda na loja" },
    soldBy: "Vendido por {{name}}", chargedBy: "Cobrado por {{name}}", printTicket: "Imprimir ticket", ticketFailed: "Não foi possível preparar o ticket. Tente novamente.",
  },
  labels: {
    toCollect: "A receber {{amount}}", review: "Pagamento a revisar", paid: "Pago", pending: "A entregar", shipped: "Enviado", delivered: "Entregue",
    completed: "Concluído", cancelled: "Cancelado", name: "Status do pedido: {{labels}}",
  },
  products: { unitPrice: "{{price}} cada", unitPriceVariant: "{{variant}} · {{price}} cada", quantity: "× {{quantity}}" },
  payment: {
    title: "Pagamento", due: "Falta {{amount}}", subtotal_one: "Subtotal · {{count}} unidade", subtotal_other: "Subtotal · {{count}} unidades",
    register: "Registrar pagamento", reported: "Pagamento reportado", reportedBy: "Enviado pelo comprador · {{date}}", voided: "Pagamento anulado", rowMenu: "Mais ações do pagamento de {{date}}",
  },
  delivery: {
    edit: "Editar", done: "Pronto", cancel: "Cancelar", modality: "Modalidade", address: "Endereço", instructions: "Instruções", receives: "Recebe",
    internalCost: "Custo interno", agency: "Agência", dispatch: "Despacho", dispatchArrival: "{{day}} · chega aprox. {{arrival}}", pickupPoint: "Ponto de retirada", undefined: "Entrega a definir", inStore: "Entregue na loja", leavesFrom: "Sai do depósito {{warehouse}}", deductedFrom: "Estoque descontado do depósito {{warehouse}}",
    method: { home: "Domicílio", agency: "Agência", store: "Retirada na loja" }, shippedOn: "Enviado em {{date}}.", shippedByVoucher: "Enviado em {{date}} · pelo voucher da {{courier}}.",
    deliveredByMessage: "Entregue em {{date}} · por uma mensagem do cliente.", deliveredToByMessage: "Entregue a <b>{{name}}</b> em {{date}} · por uma mensagem do cliente.",
    needsPayment: { ship: "Pode ser enviado quando houver um pagamento confirmado.", deliver: "Pode ser entregue quando houver um pagamento confirmado." },
  },
  customer: {
    title: "Cliente", edit: "Editar", view: "Ver cliente", viewNamed: "Ver cliente {{name}}", billing: "Faturamento", addBilling: "Adicionar dados de faturamento", saved: "Cliente salvo.",
    editTitle: "Editar cliente", billingTitle: "Dados de faturamento", billingHint: "Opcional. São usados ao emitir a boleta ou fatura deste pedido.",
    documentType: "Documento", number: "Número", billingName: "Nome ou razão social", address: "Endereço fiscal (opcional)",
    documents: { national_id: "DNI", tax_id: "RUC", foreign_id: "Carteira de estrangeiro", passport: "Passaporte" },
    cancel: "Cancelar", save: "Salvar", saving: "Salvando…", addressTooLong: "Use até 200 caracteres.",
    notSent: "Não foi possível salvar o cliente. Verifique sua conexão e tente novamente.", doubt: "Não sabemos se foi salvo. Verificando…",
    changed: "Este cliente mudou enquanto você editava. Revise os dados atuais e salve novamente.", failed: "Não foi possível salvar o cliente.",
    cancelledMeanwhile: "O pedido está cancelado; as alterações não foram salvas.",
    current: "Dados atuais do cliente: {{data}}", assigned: "Pedido atribuído a {{name}}.", phoneTaken: "Este celular já é de {{name}}.", switchTo: "Mudar para {{name}}",
    changeBack: "Voltar ao pedido",
    favorite: "Pagamento favorito", favoriteNone: "Sem pagamento favorito", favoriteGone: "Esse meio de pagamento não existe mais. Escolha outro e salve novamente.",
  },
} as const;
