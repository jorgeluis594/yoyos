/**
 * Texts of the private store design: what the buyer reads in the catalog (`catalogStorefront`, rendered through the
 * catalog's fixed Spanish translator) and what the seller reads in the web editor (`privateDesign`, in the request
 * language). The announcement, the hero description and the category names are loaded content, never keys.
 */
export const storefrontTextsEs = {
  catalogStorefront: {
    announcementLabel: "Anuncio de la tienda",
    newest: "Nuevo ingreso",
    seeMore: "Ver más",
    seeMoreLabel: "Ver más de {{name}}",
    unitPrice: "Precio unitario",
    paymentMethods: "Medios de pago: {{methods}}",
    transfer: "Transferencia {{bank}}",
    orderByChat: "Pedir por WhatsApp",
    orderByChatLabel: "Pedir por WhatsApp (se abre en una pestaña nueva)",
    floatingChatLabel: "Escribir por WhatsApp (se abre en una pestaña nueva)",
    productMessage: "Hola, me interesa {{product}}: {{link}}",
    productOptionsMessage: "Hola, me interesa {{product}} en {{options}}: {{link}}",
    storeMessage: "Hola, vi tu catálogo y tengo una consulta: {{link}}",
    searchPlaceholder: "Buscar productos",
    searchLabel: "Buscar productos",
    unavailableTitle: "Catálogo no disponible",
  },
  privateDesign: {
    title: "Diseño a medida",
    notice: "Yoyos lo hizo para tu marca y se encarga de mantenerlo. Tus clientes lo ven en tu catálogo y en tu checkout.",
  },
};

export const storefrontTextsPt: typeof storefrontTextsEs = {
  catalogStorefront: {
    announcementLabel: "Aviso da loja",
    newest: "Novidades",
    seeMore: "Ver mais",
    seeMoreLabel: "Ver mais de {{name}}",
    unitPrice: "Preço unitário",
    paymentMethods: "Meios de pagamento: {{methods}}",
    transfer: "Transferência {{bank}}",
    orderByChat: "Pedir pelo WhatsApp",
    orderByChatLabel: "Pedir pelo WhatsApp (abre em uma nova aba)",
    floatingChatLabel: "Escrever pelo WhatsApp (abre em uma nova aba)",
    productMessage: "Olá, tenho interesse em {{product}}: {{link}}",
    productOptionsMessage: "Olá, tenho interesse em {{product}} em {{options}}: {{link}}",
    storeMessage: "Olá, vi seu catálogo e tenho uma dúvida: {{link}}",
    searchPlaceholder: "Buscar produtos",
    searchLabel: "Buscar produtos",
    unavailableTitle: "Catálogo indisponível",
  },
  privateDesign: {
    title: "Design sob medida",
    notice: "A Yoyos o criou para a sua marca e cuida da manutenção. Seus clientes o veem no seu catálogo e no seu checkout.",
  },
};
