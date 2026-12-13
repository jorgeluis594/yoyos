/** The five things Yoyos does for a seller. The hero strip, the «Qué incluye» cards, the pricing receipt, the JSON-LD
   feature list and /llms.txt all read them from here, so the page and its metadata never drift apart. */
export type PillarId = "pedidos" | "cobros" | "envios" | "facturacion" | "publicaciones";

/** `phrase` completes «{name}: …» and is written as it reads mid-sentence, without a closing period. */
export type Pillar = Readonly<{ id: PillarId; name: string; phrase: string }>;

export const pillars: readonly Pillar[] = [
  { id: "pedidos", name: "Pedidos", phrase: "desde la foto que te mandan por WhatsApp" },
  { id: "cobros", name: "Cobros", phrase: "Yape, Plin o transferencia, y sabes quién te pagó" },
  { id: "envios", name: "Envíos", phrase: "Shalom, Olva o recojo, con rótulos impresos" },
  { id: "facturacion", name: "Facturación", phrase: "boletas y facturas electrónicas con tu RUC" },
  { id: "publicaciones", name: "Publicaciones", phrase: "qué publicación te vende más" },
];

/** «Pedidos: desde la foto que te mandan por WhatsApp»: one pillar as a list item. */
export function pillarSentence(pillar: Pillar): string {
  return `${pillar.name}: ${pillar.phrase}`;
}

/** «Desde la foto que te mandan por WhatsApp.»: the line of a pillar's card, under its name. */
export function pillarLine(pillar: Pillar): string {
  return `${pillar.phrase.charAt(0).toUpperCase()}${pillar.phrase.slice(1)}.`;
}
