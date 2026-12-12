/** The seller texts of a saved order's view (`orderSaved.*`): header, «Pago», «Entrega», «Cliente» and **Editar cliente**. «Nueva venta» keeps `orderView.*`. */
export const orderSavedTextsEs = {
  header: {
    more: "Más acciones", printShort: "Rótulo", unsaved: "Cambios sin guardar", discard: "Descartar", info: "Datos del pedido",
    copyLink: "Copiar enlace", copied: "Enlace copiado.", copyFailed: "No se pudo copiar el enlace.", chooseStoreLink: "Elegir link de la tienda",
    generalPublic: "Público general", whatsappCustomer: "Cliente del chat de WhatsApp",
    from: { manual: "Registrado por el vendedor", catalog: "Desde el catálogo", whatsapp: "Desde WhatsApp" },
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
} as const;

export const orderSavedTextsPt = {
  header: {
    more: "Mais ações", printShort: "Etiqueta", unsaved: "Alterações não salvas", discard: "Descartar", info: "Dados do pedido",
    copyLink: "Copiar link", copied: "Link copiado.", copyFailed: "Não foi possível copiar o link.", chooseStoreLink: "Escolher link da loja",
    generalPublic: "Público geral", whatsappCustomer: "Cliente do chat do WhatsApp",
    from: { manual: "Registrado pelo vendedor", catalog: "Pelo catálogo", whatsapp: "Pelo WhatsApp" },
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
} as const;
