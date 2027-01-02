/** The list address the list's links pass in React Router location state when they open one of its rows. */
export type ListReturn = Readonly<{ from: string }>;

/**
 * Where a page under a list returns to: the list as the person left it when they came from it in this tab (the browser keeps the state
 * across a reload, like Back; a link from elsewhere, a new tab or a shared link carries none), otherwise the list's first page.
 * The state counts only when it is a path of that list in the same locale, never a nested path or another site.
 */
export function listReturnPath(section: "customers" | "discounts", state: unknown, pathname: string): string {
  const [, locale] = pathname.split("/");
  const first = `/${locale}/${section}`;
  const from = typeof state === "object" && state !== null && "from" in state ? state.from : null;
  const isList = new RegExp(`^/[A-Za-z-]+/${section}(\\?[^#]*)?$`);
  return typeof from === "string" && isList.test(from) && from.startsWith(first) ? from : first;
}
