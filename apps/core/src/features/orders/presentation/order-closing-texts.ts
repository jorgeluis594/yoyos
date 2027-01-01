/** The web texts of «Cierre de pedidos», mounted as `orderClosing` in `app/locales.ts`. */
export const orderClosingTexts = {
  es: {
    title: "Cierre de pedidos",
    description: "Elige hasta cuándo tus clientes pueden sumar productos al mismo pedido por WhatsApp.",
    question: "¿Cuándo se cierra un pedido?",
    options: {
      confirmation_or_payment: { label: "Al confirmar o pagar", description: "Cada compra va por separado. Si tu cliente quiere algo más después de confirmar o pagar, se crea otro pedido." },
      dispatch: { label: "Al despachar", description: "Deja que tus clientes acumulen compras y envíales todo junto. Pueden seguir sumando productos hasta que lo envíes y solo pagan la diferencia." },
    },
    dispatchNote: "Cuando envíes un pedido, márcalo como enviado para que la próxima compra empiece en uno nuevo. También se cierra al emitir su boleta o factura.",
    save: "Guardar", saved: "Cierre de pedidos guardado.",
    saveFailed: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.", inDoubt: "No sabemos si se guardó. Verificando…",
    loadFailed: "No se pudo cargar.", retry: "Reintentar", leave: "¿Descartar los cambios?", discard: "Descartar", stay: "Seguir editando",
  },
  pt: {
    title: "Fechamento de pedidos",
    description: "Escolha até quando seus clientes podem adicionar produtos ao mesmo pedido pelo WhatsApp.",
    question: "Quando um pedido fecha?",
    options: {
      confirmation_or_payment: { label: "Ao confirmar ou pagar", description: "Cada compra fica separada. Se o cliente quiser algo mais depois de confirmar ou pagar, um novo pedido é criado." },
      dispatch: { label: "Ao despachar", description: "Deixe seus clientes acumularem compras e envie tudo junto. Eles podem continuar adicionando produtos até o envio e pagam só a diferença." },
    },
    dispatchNote: "Ao enviar um pedido, marque-o como enviado para que a próxima compra comece em um novo. Ele também fecha ao emitir a boleta ou fatura.",
    save: "Salvar", saved: "Fechamento de pedidos salvo.",
    saveFailed: "Não foi possível salvar. Verifique sua conexão e tente de novo.", inDoubt: "Não sabemos se foi salvo. Verificando…",
    loadFailed: "Não foi possível carregar.", retry: "Tentar de novo", leave: "Descartar as alterações?", discard: "Descartar", stay: "Continuar editando",
  },
} as const;
