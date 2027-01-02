export const orderTaxDocumentTranslations = {
  es: {
    orderTaxDocument: {
      kind: { consumer: 'boleta', business: 'factura' }, title: { consumer: 'Boleta {{number}}', business: 'Factura {{number}}' },
      status: { queued: 'enviando a SUNAT', unconfirmed: 'sin confirmar', rejected: 'rechazada', voided: 'anulada en SUNAT' },
      send: 'Enviar {{type}}', to_send: 'Envíale la {{type}} a tu cliente.', no_phone: 'El pedido no tiene el celular del cliente.',
      buyer_document_missing: 'No se emitió la {{type}}: el pedido pasa de S/ 700 y falta el documento del cliente.',
      business_data_missing: 'No se emitió la {{type}}: falta el RUC o la razón social.',
      invoicing_unavailable: 'No se emitió la {{type}}: revisa tu facturación electrónica.',
      failed: 'No se pudo emitir la {{type}}.', issueOnWeb: 'Emítela en la web.',
    },
  },
  'pt-BR': {
    orderTaxDocument: {
      kind: { consumer: 'boleta', business: 'fatura' }, title: { consumer: 'Boleta {{number}}', business: 'Fatura {{number}}' },
      status: { queued: 'enviando à SUNAT', unconfirmed: 'sem confirmação', rejected: 'rejeitada', voided: 'anulada na SUNAT' },
      send: 'Enviar {{type}}', to_send: 'Envie a {{type}} ao seu cliente.', no_phone: 'O pedido não tem o celular do cliente.',
      buyer_document_missing: 'A {{type}} não foi emitida: o pedido passa de S/ 700 e falta o documento do cliente.',
      business_data_missing: 'A {{type}} não foi emitida: falta o RUC ou a razão social.',
      invoicing_unavailable: 'A {{type}} não foi emitida: revise seu faturamento eletrônico.',
      failed: 'Não foi possível emitir a {{type}}.', issueOnWeb: 'Emita na web.',
    },
  },
} as const;
