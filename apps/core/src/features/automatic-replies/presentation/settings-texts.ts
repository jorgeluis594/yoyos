import { defaultKeywords } from "@shared/reply-keyword";

/** The web texts of «Respuestas automáticas», mounted as `automaticReplies` in `app/locales.ts`. */
export const settingsTexts = {
  es: {
    title: "Respuestas automáticas", pause: "Pausa si escribes en el chat", unit: "Unidad de la pausa", minutes: "minutos", hours: "horas",
    off: "Apagado", takesOrder: "Solo toma el pedido", attends: "Atiende solo", notConnected: "Aún no disponible",
    linkRequired: "Elige primero el link de tu tienda", disconnected: "WhatsApp desconectado", goToAppearance: "Ir a Apariencia de la tienda",
    keyword: "Palabra clave", defaultKeyword: defaultKeywords.es, keywordEmpty: "Escribe una palabra.",
    keywordFormat: "Usa una sola palabra, de 3 a 30 letras o números.",
    countTitle: "Mensajes de Yoyos este mes", countUsed: "{{sent}} de {{free}} gratis", countLeft: "Te quedan {{left}}",
    countOver: "{{sent}} este mes", countFreeUsed: "Ya usaste los {{free}} gratis", countStopped: "Yoyos dejó de enviar: agrega una tarjeta en Meta",
    countLoading: "Cargando…",
    outOfRange: "Elige entre 1 minuto y 24 horas.", save: "Guardar", saved: "Cambios guardados.",
    saveFailed: "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.", inDoubt: "No sabemos si se guardó. Verificando…",
    loadFailed: "No se pudo cargar.", retry: "Reintentar", leave: "¿Descartar los cambios?", discard: "Descartar", stay: "Seguir editando",
  },
  pt: {
    title: "Respostas automáticas", pause: "Pausa se você escrever no chat", unit: "Unidade da pausa", minutes: "minutos", hours: "horas",
    off: "Desligado", takesOrder: "Só anota o pedido", attends: "Atende sozinho", notConnected: "Ainda não disponível",
    linkRequired: "Escolha primeiro o link da sua loja", disconnected: "WhatsApp desconectado", goToAppearance: "Ir para Aparência da loja",
    keyword: "Palavra-chave", defaultKeyword: defaultKeywords.pt, keywordEmpty: "Escreva uma palavra.",
    keywordFormat: "Use uma só palavra, de 3 a 30 letras ou números.",
    countTitle: "Mensagens do Yoyos este mês", countUsed: "{{sent}} de {{free}} grátis", countLeft: "Restam {{left}}",
    countOver: "{{sent}} este mês", countFreeUsed: "Você já usou as {{free}} grátis", countStopped: "O Yoyos parou de enviar: adicione um cartão na Meta",
    countLoading: "Carregando…",
    outOfRange: "Escolha entre 1 minuto e 24 horas.", save: "Salvar", saved: "Alterações salvas.",
    saveFailed: "Não foi possível salvar. Verifique sua conexão e tente de novo.", inDoubt: "Não sabemos se foi salvo. Verificando…",
    loadFailed: "Não foi possível carregar.", retry: "Tentar de novo", leave: "Descartar as alterações?", discard: "Descartar", stay: "Continuar editando",
  },
} as const;
