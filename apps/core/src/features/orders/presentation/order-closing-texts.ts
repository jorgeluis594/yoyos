/** The web texts of «Cierre de pedidos», mounted as `orderClosing` in `app/locales.ts`. */
export const orderClosingTexts = {
  es: {
    title: "Cierre de pedidos",
    description: "Mientras un pedido está abierto, lo que el cliente pide por WhatsApp se agrega a ese pedido. Cuando se cierra, lo siguiente que pida crea un pedido nuevo.",
    question: "¿Cuándo se cierra un pedido?",
    options: {
      confirmation_or_payment: { label: "Al confirmar o pagar", description: "Se cierra apenas el cliente confirma su pedido o paga." },
      dispatch: { label: "Al despachar", description: "El cliente puede seguir sumando productos después de pagar, hasta que marques el pedido como enviado o entregado, o emitas su boleta o factura. Lo que agregue queda por cobrar." },
    },
    dispatchNote: "Registra el pago y marca tus pedidos como enviados: los que no marques seguirán recibiendo productos.",
    save: "Guardar", saved: "Cierre de pedidos guardado.",
    saveFailed: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.", inDoubt: "No sabemos si se guardó. Verificando…",
    loadFailed: "No se pudo cargar.", retry: "Reintentar", leave: "¿Descartar los cambios?", discard: "Descartar", stay: "Seguir editando",
  },
  pt: {
    title: "Fechamento de pedidos",
    description: "Enquanto um pedido está aberto, o que o cliente pede pelo WhatsApp é adicionado a esse pedido. Quando fecha, o próximo item que ele pedir cria um pedido novo.",
    question: "Quando um pedido fecha?",
    options: {
      confirmation_or_payment: { label: "Ao confirmar ou pagar", description: "Fecha assim que o cliente confirma o pedido ou paga." },
      dispatch: { label: "Ao despachar", description: "O cliente pode continuar adicionando produtos depois de pagar, até você marcar o pedido como enviado ou entregue, ou emitir a boleta ou fatura dele. O que ele adicionar fica a cobrar." },
    },
    dispatchNote: "Registre o pagamento e marque seus pedidos como enviados: os que você não marcar continuarão recebendo produtos.",
    save: "Salvar", saved: "Fechamento de pedidos salvo.",
    saveFailed: "Não foi possível salvar. Verifique sua conexão e tente de novo.", inDoubt: "Não sabemos se foi salvo. Verificando…",
    loadFailed: "Não foi possível carregar.", retry: "Tentar de novo", leave: "Descartar as alterações?", discard: "Descartar", stay: "Continuar editando",
  },
} as const;
