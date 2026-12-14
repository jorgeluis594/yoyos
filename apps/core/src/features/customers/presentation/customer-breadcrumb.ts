/** The list address the list's links pass in React Router location state when they open a customer. */
export type CustomerListReturn = Readonly<{ from: string }>;

/** `/es-PE/customers` or `/es-PE/customers?search=4567&page=3`, never a nested path or another site. */
const listPath = /^\/[A-Za-z-]+\/customers(\?[^#]*)?$/;

/**
 * Where «Clientes» in the breadcrumb of the detail goes: the list as the seller left it when they came from it in this tab (the browser keeps the state
 * across a reload, like Back; a link from an order, a new tab or a shared link carries none), otherwise the list's first page.
 * The state counts only when it is a list path of the same locale.
 */
export function customerListReturnPath(state: unknown, pathname: string): string {
  const [, locale] = pathname.split("/");
  const first = `/${locale}/customers`;
  const from = typeof state === "object" && state !== null && "from" in state ? state.from : null;
  return typeof from === "string" && listPath.test(from) && from.startsWith(`/${locale}/customers`) ? from : first;
}
