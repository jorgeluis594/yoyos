import type { ListRow } from "@core/src/features/messaging-connection/domain/outgoing-message";
import type { TakingOffer } from "@core/src/features/automatic-replies/domain/taking/taking-content";

export const maxRowTitle = 24;
export const maxRowDescription = 72;
export const maxListRows = 10;

export type OptionListLabels = Readonly<{
  /** The last row when more offers exist than fit. */
  other: string;
  /** What is paid now, and what is paid on receiving; without a total, only the second. Empty when there is nothing to say. */
  total: (offer: TakingOffer) => string;
}>;

const cut = (text: string, length: number) => (length <= 0 ? "" : text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`);
const folded = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** The offers that have a row, which are the ones a row id can mean. */
export const shownOffers = <Offer>(offers: readonly Offer[]): readonly Offer[] =>
  offers.length > maxListRows ? offers.slice(0, maxListRows - 1) : offers;

/** The rows of a list: up to 10, else the first 9 and «Otra agencia». A row id is `<replyId>:<position>`, the position in the offers. */
export function optionList(replyId: string, offers: readonly TakingOffer[], labels: OptionListLabels): readonly ListRow[] {
  const shown = shownOffers(offers);
  const rows = shown.map((offer, position) => {
    const amount = labels.total(offer);
    const address = offer.address ? cut(offer.address, maxRowDescription - (amount ? amount.length + 3 : 0)) : "";
    return { id: `${replyId}:${position}`, title: cut(offer.name, maxRowTitle), description: [address, amount].filter(Boolean).join(" · ") || null };
  });
  const distinct = distinctTitles(rows, shown);
  return shown.length < offers.length ? [...distinct, { id: `${replyId}:${shown.length}`, title: labels.other, description: null }] : distinct;
}

/** Two rows never read the same: the courier is added when it tells them apart, a number otherwise. */
function distinctTitles(rows: readonly ListRow[], offers: readonly TakingOffer[]): readonly ListRow[] {
  const read = (row: ListRow) => `${folded(row.title)}\n${folded(row.description ?? "")}`;
  const repeated = (list: readonly ListRow[]) => new Set(list.map(read).filter((key, index, keys) => keys.indexOf(key) !== index));
  const withSuffix = (row: ListRow, suffix: string) => ({ ...row, title: `${cut(row.title, maxRowTitle - suffix.length - 1)} ${suffix}` });
  const twice = repeated(rows);
  const byCourier = rows.map((row, index) => {
    const { courier } = offers[index]!;
    return twice.has(read(row)) && courier ? withSuffix(row, cut(courier, 10)) : row;
  });
  const still = repeated(byCourier);
  const seen = new Map<string, number>();
  return byCourier.map((row) => {
    const key = read(row);
    if (!still.has(key)) return row;
    const number = (seen.get(key) ?? 0) + 1;
    seen.set(key, number);
    return withSuffix(row, String(number));
  });
}
