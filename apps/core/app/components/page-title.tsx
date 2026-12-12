/** The browser tab's title: the page's name followed by the brand, such as «Pedido #1126 · Yoyos». React places it in the document head. */
export function PageTitle({ children }: Readonly<{ children: string }>) {
  return <title>{`${children} · Yoyos`}</title>;
}
