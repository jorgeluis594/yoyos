export type FaqEntry = Readonly<{ number: number; question: string }
  & ({ visibility: "published"; answer: string } | { visibility: "hidden" })>;

export const faqEntries: readonly FaqEntry[] = [
  {
    number: 13,
    question: "¿Para qué tipo de negocio es Yoyos?",
    visibility: "published",
    answer:
      "Para emprendedores que venden por redes sociales: muestran sus productos en TikTok, Instagram o Facebook y cierran la venta por WhatsApp.",
  },
  {
    number: 14,
    question: "¿Cuánto cuesta Yoyos?",
    visibility: "published",
    answer:
      "Yoyos es gratis hasta 50 pedidos al mes. Al pasar de 50, cuesta S/ 50 al mes + IGV, sin comisión por pedido. Es igual si ya vendes o recién empiezas.",
  },
  {
    number: 1,
    question: "¿Puedo dejar el Excel y seguir vendiendo por WhatsApp?",
    visibility: "published",
    answer:
      "Sí, y sigues usando WhatsApp. Yoyos no te cambia la forma de vender: tus clientes te escriben como siempre. Lo que te ahorras es pasar cada pedido del chat al Excel: cuando te mandan la foto del producto, Yoyos arma el pedido, y tu cliente completa su dirección y elige el envío en el link que tú le compartes.",
  },
  {
    number: 12,
    question: "¿Yoyos emite boletas y facturas electrónicas?",
    visibility: "published",
    answer: "Sí. Yoyos emite boletas y facturas electrónicas de SUNAT con tu RUC.",
  },
  {
    number: 2,
    question: "¿Es difícil aprender a usar Yoyos?",
    visibility: "published",
    answer:
      "No. Sabemos que entre ventas y despachos no te sobra tiempo; por eso Yoyos se usa desde tu celular, junto al WhatsApp que ya tienes. En la demo te ayudamos a dejar Yoyos listo con tus productos.",
  },
  {
    number: 4,
    question: "¿Qué hace Yoyos que no haga un catálogo o una lista de pedidos?",
    visibility: "published",
    answer:
      "Un catálogo o una lista te sirven para mostrar tus productos y anotar. Yoyos va más allá: arma el pedido desde la foto que te manda tu cliente por WhatsApp, cotiza el envío por zona y distrito, te da un link para compartir con tu cliente donde elige agencia Shalom u Olva, domicilio o recojo y sube su comprobante de Yape o Plin, y te deja imprimir los rótulos. Te ahorra trabajo en todo el camino, del chat al despacho.",
  },
  {
    number: 5,
    question: "¿Mis clientes tienen que bajar otra app?",
    visibility: "published",
    answer:
      "Tus clientes no necesitan bajar nada. Te siguen escribiendo por WhatsApp y, cuando el pedido está listo, les mandas un link para confirmar sus datos y pagar desde el celular, sin crear cuenta.",
  },
  // 6. «¿Qué pasa con mis datos y los de mis clientes?» stays hidden until its answer is approved.
  { number: 6, question: "¿Qué pasa con mis datos y los de mis clientes?", visibility: "hidden" },
  {
    number: 7,
    question: "¿Me sirve Yoyos si recién empiezo o vendo poco?",
    visibility: "published",
    answer:
      "Sí: justo cuando empiezas es el mejor momento para ordenarte. Cada pedido que copias a mano del chat al cuaderno, cada dirección que vuelves a pedir y cada captura de Yape que buscas te quitan tiempo que podrías usar para vender. Y cuando las ventas suben, ya tienes todo listo para atender más pedidos sin enredarte.",
  },
  {
    number: 9,
    question: "¿Necesito una impresora especial para los rótulos?",
    visibility: "published",
    answer:
      "Yoyos imprime en impresoras de etiquetas y estamos sumando más modelos. En la demo te decimos cuál te conviene.",
  },
  {
    number: 11,
    question: "¿Me pueden bloquear el número de WhatsApp?",
    visibility: "published",
    answer:
      "Yoyos se conecta a tu WhatsApp como un dispositivo vinculado, igual que WhatsApp Web. Lee los mensajes que te llegan y envía solo los que tú escribes o confirmas con un toque: no hace envíos masivos ni escribe en grupos. Yoyos no es un servicio de WhatsApp ni de Meta, así que no podemos garantizar que WhatsApp nunca aplique restricciones, pero Yoyos no hace las acciones que suelen motivarlas, como el spam o los mensajes masivos. Puedes desvincular Yoyos cuando quieras desde la app o desde WhatsApp > Dispositivos vinculados.",
  },
];
