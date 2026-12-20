export type OrderBuyerLabel =
  | Readonly<{ kind: "name"; name: string }>
  | Readonly<{ kind: "phone"; phone: string }>
  | Readonly<{ kind: "username"; username: string }>
  | Readonly<{ kind: "none" }>;

type BuyerData = Readonly<{ name: string | null; phone: string | null }>;
type BuyerContact = Readonly<{ phone: string | null; username: string | null }>;

const present = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/**
 * Who the buyer of an order is, in display order: the buyer's name, the buyer's phone, the chat contact's
 * number, the contact's username. Platforms format the phone and prefix the username with «@».
 */
export function orderBuyerLabel(buyer: BuyerData | null, buyerContact: BuyerContact | null): OrderBuyerLabel {
  const name = present(buyer?.name);
  if (name) return { kind: "name", name };
  const phone = present(buyer?.phone) ?? present(buyerContact?.phone);
  if (phone) return { kind: "phone", phone };
  const username = present(buyerContact?.username);
  return username ? { kind: "username", username } : { kind: "none" };
}
