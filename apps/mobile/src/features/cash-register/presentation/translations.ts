export const translations = {
  es: {
    cashRegister: {
      title: "Caja", loading: "Cargando la caja", loadError: "No pudimos cargar la caja.", retry: "Reintentar",
      openedToday: "Abierta por {{name}} hoy a las {{time}}", openedOn: "Abierta por {{name}} el {{date}} a las {{time}}",
      openAgain: "Abrir caja", closedShift: "Turno cerrado", openedBy: "Abrió {{name}}, {{date}}", closedBy: "Cerró {{name}}, {{date}}",
      earlierShifts: "Turnos anteriores", closedByOther: "{{name}} ya cerró la caja.", deletedAccount: "Cuenta eliminada", closedMeanwhile: "La caja ya se cerró.",
      notSent: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.", inDoubt: "No sabemos si se guardó. Verificando…",
      unverified: "No sabemos si se guardó.", verify: "Verificar de nuevo", invalidAmount: "Escribe un importe de 0 o más, con hasta 2 decimales.",
      open: {
        title: "La caja está cerrada", amount: "Monto inicial", submit: "Abrir caja", submitting: "Abriendo…",
        invalidAmount: "Escribe un importe de 0 o más, con hasta 2 decimales.", alreadyOpen: "{{name}} ya abrió la caja a las {{time}} con {{amount}}.",
        notSent: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.", inDoubt: "No sabemos si se guardó. Verificando…",
        shiftClosed: "La caja de ese intento ya se cerró. Vuelve a abrirla.", unverified: "No sabemos si se guardó. Vuelve a tocar Abrir caja: no se abre un segundo turno.",
      },
      summary: {
        sales: "Ventas", salesCount: "Ventas en tienda", sold: "Vendido", byMethod: "Por medio de cobro", cash: "Efectivo", opening: "Monto inicial", received: "Cobros en efectivo",
        expenses: "Gastos", expected: "Efectivo esperado", counted: "Contado", difference: "Diferencia", noExpenses: "No hay gastos.", noSales: "Aún no hay ventas.",
        bySeller: "Por vendedor", sellerSales_one: "{{count}} venta", sellerSales_other: "{{count}} ventas", voided: "Anulado", voidedBy: "Anulado por {{name}}, {{date}}",
        recordedBy: "{{date}} · {{name}}", askAdmin: "Si un gasto tiene un error, pide a quien administra la tienda que lo anule.",
        methods: { cash: "Efectivo", digital_wallet: "Billetera digital", bank_transfer: "Transferencia", card: "Tarjeta" },
      },
      difference: { even: "Cuadra", missing: "Faltan {{amount}}", over: "Sobran {{amount}}" },
      expense: {
        record: "Registrar gasto", recording: "Registrando…", amount: "Monto", motive: "Motivo", cancel: "Cancelar",
        invalidAmount: "Escribe un importe mayor a 0 con hasta 2 decimales.", missingMotive: "Escribe el motivo.", recorded: "Gasto registrado.",
        conflict: "Ese gasto ya se registró. Revisa la lista.", earlierUnverified: "No sabemos si el gasto anterior se guardó. Toca Registrar gasto para verificarlo de nuevo.", storedEarlier: "El gasto anterior sí se registró. Revisa la lista antes de anotarlo de nuevo.",
        maybeInClosedShift: "La caja ya se cerró. El gasto puede haber quedado en ese turno: revísalo antes de anotarlo de nuevo.",
        void: "Anular gasto", voidNamed: "Anular gasto: {{motive}}", voidTitle: "¿Anular el gasto de {{amount}}?", voidBody: "{{motive}}. El monto vuelve al efectivo esperado.",
        keep: "Mantener gasto", voided: "Gasto anulado.", voidClosed: "La caja ya se cerró. Este gasto no se puede anular.",
      },
      close: {
        title: "Cerrar caja", submit: "Cerrar caja", submitting: "Cerrando…", keep: "Seguir vendiendo", expected: "Efectivo esperado", counted: "Efectivo contado",
        hint: "Cuenta todo el efectivo de la caja, también el monto inicial. Si guardaste ahí efectivo de otros pedidos, no lo cuentes. Después de cerrar no podrás cambiar nada de este turno.",
        changed: "El efectivo esperado cambió mientras contabas. Ahora es {{amount}}.",
      },
      shifts: {
        title: "Turnos anteriores", loading: "Cargando turnos", empty: "Aún no hay turnos cerrados.", loadError: "No pudimos cargar los turnos.", notFound: "No encontramos este turno.",
        loadMore: "Cargar más", allBranches: "Todas las sucursales", opening: "Apertura", closing: "Cierre", sold: "Vendido", viewNamed: "Ver turno del {{date}}",
      },
    },
  },
  "pt-BR": {
    cashRegister: {
      title: "Caixa", loading: "Carregando o caixa", loadError: "Não foi possível carregar o caixa.", retry: "Tentar novamente",
      openedToday: "Aberto por {{name}} hoje às {{time}}", openedOn: "Aberto por {{name}} em {{date}} às {{time}}",
      openAgain: "Abrir caixa", closedShift: "Turno fechado", openedBy: "Abriu {{name}}, {{date}}", closedBy: "Fechou {{name}}, {{date}}",
      earlierShifts: "Turnos anteriores", closedByOther: "{{name}} já fechou o caixa.", deletedAccount: "Conta excluída", closedMeanwhile: "O caixa já foi fechado.",
      notSent: "Não foi possível salvar. Verifique sua conexão e tente novamente.", inDoubt: "Não sabemos se foi salvo. Verificando…",
      unverified: "Não sabemos se foi salvo.", verify: "Verificar novamente", invalidAmount: "Digite um valor de 0 ou mais, com até 2 casas decimais.",
      open: {
        title: "O caixa está fechado", amount: "Valor inicial", submit: "Abrir caixa", submitting: "Abrindo…",
        invalidAmount: "Digite um valor de 0 ou mais, com até 2 casas decimais.", alreadyOpen: "{{name}} já abriu o caixa às {{time}} com {{amount}}.",
        notSent: "Não foi possível salvar. Verifique sua conexão e tente novamente.", inDoubt: "Não sabemos se foi salvo. Verificando…",
        shiftClosed: "O caixa dessa tentativa já foi fechado. Abra novamente.", unverified: "Não sabemos se foi salvo. Toque em Abrir caixa de novo: não se abre um segundo turno.",
      },
      summary: {
        sales: "Vendas", salesCount: "Vendas na loja", sold: "Vendido", byMethod: "Por forma de pagamento", cash: "Dinheiro", opening: "Valor inicial", received: "Recebido em dinheiro",
        expenses: "Despesas", expected: "Dinheiro esperado", counted: "Contado", difference: "Diferença", noExpenses: "Não há despesas.", noSales: "Ainda não há vendas.",
        bySeller: "Por vendedor", sellerSales_one: "{{count}} venda", sellerSales_other: "{{count}} vendas", voided: "Anulada", voidedBy: "Anulada por {{name}}, {{date}}",
        recordedBy: "{{date}} · {{name}}", askAdmin: "Se uma despesa tiver um erro, peça a quem administra a loja que a anule.",
        methods: { cash: "Dinheiro", digital_wallet: "Carteira digital", bank_transfer: "Transferência", card: "Cartão" },
      },
      difference: { even: "Confere", missing: "Faltam {{amount}}", over: "Sobram {{amount}}" },
      expense: {
        record: "Registrar despesa", recording: "Registrando…", amount: "Valor", motive: "Motivo", cancel: "Cancelar",
        invalidAmount: "Digite um valor maior que 0 com até 2 casas decimais.", missingMotive: "Escreva o motivo.", recorded: "Despesa registrada.",
        conflict: "Essa despesa já foi registrada. Revise a lista.", earlierUnverified: "Não sabemos se a despesa anterior foi salva. Toque em Registrar despesa para verificar novamente.", storedEarlier: "A despesa anterior foi registrada. Revise a lista antes de anotá-la de novo.",
        maybeInClosedShift: "O caixa já foi fechado. A despesa pode ter ficado nesse turno: revise antes de anotá-la de novo.",
        void: "Anular despesa", voidNamed: "Anular despesa: {{motive}}", voidTitle: "Anular a despesa de {{amount}}?", voidBody: "{{motive}}. O valor volta ao dinheiro esperado.",
        keep: "Manter despesa", voided: "Despesa anulada.", voidClosed: "O caixa já foi fechado. Esta despesa não pode ser anulada.",
      },
      close: {
        title: "Fechar caixa", submit: "Fechar caixa", submitting: "Fechando…", keep: "Continuar vendendo", expected: "Dinheiro esperado", counted: "Dinheiro contado",
        hint: "Conte todo o dinheiro do caixa, inclusive o valor inicial. Se você guardou ali dinheiro de outros pedidos, não o conte. Depois de fechar não será possível mudar nada deste turno.",
        changed: "O dinheiro esperado mudou enquanto você contava. Agora é {{amount}}.",
      },
      shifts: {
        title: "Turnos anteriores", loading: "Carregando turnos", empty: "Ainda não há turnos fechados.", loadError: "Não foi possível carregar os turnos.", notFound: "Não encontramos este turno.",
        loadMore: "Carregar mais", allBranches: "Todas as filiais", opening: "Abertura", closing: "Fechamento", sold: "Vendido", viewNamed: "Ver turno de {{date}}",
      },
    },
  },
} as const;
