/** The texts of discounts in «Nueva venta», the order and its review, merged into the app's translations. */
export const orderDiscountTextsEs = {
  line: { add: "Descuento", edit: "Editar descuento", addLabel: "Descuento en {{name}}", editLabel: "Editar descuento de {{name}}" },
  totals: { add: "Agregar descuento", edit: "Editar descuento", row: "Descuento", freeDelivery: "Entrega gratis desde {{minimum}}" },
  mark: { promotion: "Promoción {{name}} · {{value}}", manual: "Descuento {{value}}" },
  value: { percent: "{{percent}} %", perUnit: "{{amount}} por unidad" },
  form: {
    title: "Descuento", kind: "Tipo de descuento", percent: "Porcentaje", amount: "Monto", amountPerUnit: "Monto por unidad",
    reason: "Motivo (opcional)", reasonHint: "Solo lo ve tu equipo.", result: "Rebaja {{off}}. Quedan {{left}}.",
    cap: "Tu máximo para este pedido: {{maximum}} en total.", others: "Ya hay {{amount}} en otros descuentos.",
    overCap: "Supera tu máximo.", lowerOnly: "Solo puedes bajar o quitar este descuento.", stopped: "Ya no puedes dar descuentos.",
    apply: "Aplicar descuento", remove: "Quitar descuento", close: "Cerrar",
    errors: {
      percent: "Escribe un porcentaje entero de 1 a {{max}}.", amount: "Escribe un monto mayor que 0.", overPrice: "No puede ser mayor que el precio.",
      leaveSomething: "Deja al menos {{minimum}} por cobrar en productos.", promotion: "La promoción de este producto ya rebaja lo mismo o más.", nothing: "Este descuento no rebaja nada.",
    },
  },
  review: { willRemove: "Los descuentos dados a mano se quitarán al confirmar." },
  refusal: {
    covers: { title: "Los descuentos cubren todo el pedido", body: "Quita todos los descuentos dados a mano o cambia los productos." },
    given: { title: "Supera tu máximo", body: "Tu máximo para este pedido: {{maximum}} en total." },
    givenNone: { title: "Ya no puedes dar descuentos", body: "Quita todos los descuentos dados a mano o pide a quien administra la tienda que haga el cambio." },
    weighs: { title: "Los descuentos superan tu máximo", body: "Con este cambio, los descuentos de {{discounts}} superan tu máximo para este pedido: {{maximum}} en total. Quita todos los descuentos dados a mano o pide a quien administra la tienda que haga el cambio." },
    weighsNone: { title: "No puedes guardar este cambio con los descuentos", body: "Con este cambio, los descuentos de {{discounts}} pesan más en el pedido. Quita todos los descuentos dados a mano o pide a quien administra la tienda que haga el cambio." },
    invalid: { title: "Revisa los descuentos", body: "Uno de los descuentos ya no se puede aplicar. Quítalo o cámbialo y vuelve a guardar." },
    remove: "Quitar descuentos", back: "Volver",
  },
  loss: {
    title: "Este pedido pierde la entrega gratis",
    minimum: "Con {{products}} en productos no llega al mínimo de {{minimum}}. Se cobrará la entrega de {{delivery}} y el total será {{total}}.",
    option: "La opción de entrega elegida no tiene entrega gratis. Se cobrará la entrega de {{delivery}} y el total será {{total}}.",
    atDestination: "La opción de entrega elegida se paga en destino: el cliente pagará la entrega al recibir.",
    accept: "Guardar y cobrar entrega", acceptAtDestination: "Guardar cambios", back: "Volver",
  },
};

export const orderDiscountTextsPt: typeof orderDiscountTextsEs = {
  line: { add: "Desconto", edit: "Editar desconto", addLabel: "Desconto em {{name}}", editLabel: "Editar desconto de {{name}}" },
  totals: { add: "Adicionar desconto", edit: "Editar desconto", row: "Desconto", freeDelivery: "Entrega grátis a partir de {{minimum}}" },
  mark: { promotion: "Promoção {{name}} · {{value}}", manual: "Desconto {{value}}" },
  value: { percent: "{{percent}} %", perUnit: "{{amount}} por unidade" },
  form: {
    title: "Desconto", kind: "Tipo de desconto", percent: "Porcentagem", amount: "Valor", amountPerUnit: "Valor por unidade",
    reason: "Motivo (opcional)", reasonHint: "Só a sua equipe vê.", result: "Desconto de {{off}}. Restam {{left}}.",
    cap: "Seu máximo para este pedido: {{maximum}} no total.", others: "Já há {{amount}} em outros descontos.",
    overCap: "Passa do seu máximo.", lowerOnly: "Você só pode reduzir ou remover este desconto.", stopped: "Você não pode mais dar descontos.",
    apply: "Aplicar desconto", remove: "Remover desconto", close: "Fechar",
    errors: {
      percent: "Digite uma porcentagem inteira de 1 a {{max}}.", amount: "Digite um valor maior que 0.", overPrice: "Não pode ser maior que o preço.",
      leaveSomething: "Deixe pelo menos {{minimum}} a cobrar em produtos.", promotion: "A promoção deste produto já dá o mesmo desconto ou mais.", nothing: "Este desconto não reduz nada.",
    },
  },
  review: { willRemove: "Os descontos dados manualmente serão removidos ao confirmar." },
  refusal: {
    covers: { title: "Os descontos cobrem todo o pedido", body: "Remova todos os descontos dados manualmente ou troque os produtos." },
    given: { title: "Ultrapassa o seu máximo", body: "Seu máximo para este pedido: {{maximum}} no total." },
    givenNone: { title: "Você não pode mais dar descontos", body: "Remova todos os descontos dados manualmente ou peça a quem administra a loja que faça a alteração." },
    weighs: { title: "Os descontos ultrapassam o seu máximo", body: "Com esta alteração, os descontos de {{discounts}} ultrapassam o seu máximo para este pedido: {{maximum}} no total. Remova todos os descontos dados manualmente ou peça a quem administra a loja que faça a alteração." },
    weighsNone: { title: "Você não pode salvar esta alteração com os descontos", body: "Com esta alteração, os descontos de {{discounts}} pesam mais no pedido. Remova todos os descontos dados manualmente ou peça a quem administra a loja que faça a alteração." },
    invalid: { title: "Revise os descontos", body: "Um dos descontos não pode mais ser aplicado. Remova-o ou altere-o e salve novamente." },
    remove: "Remover descontos", back: "Voltar",
  },
  loss: {
    title: "Este pedido perde a entrega grátis",
    minimum: "Com {{products}} em produtos não atinge o mínimo de {{minimum}}. A entrega de {{delivery}} será cobrada e o total será {{total}}.",
    option: "A opção de entrega escolhida não tem entrega grátis. A entrega de {{delivery}} será cobrada e o total será {{total}}.",
    atDestination: "A opção de entrega escolhida é paga no destino: o cliente pagará a entrega ao receber.",
    accept: "Salvar e cobrar entrega", acceptAtDestination: "Salvar alterações", back: "Voltar",
  },
};
