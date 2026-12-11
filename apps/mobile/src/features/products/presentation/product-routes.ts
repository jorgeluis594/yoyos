/** The product editor's routes: `/products/new/...` while creating and `/products/<id>/...` while editing. */
export type EditorRoute = "options" | "variants" | "volume-prices";

export function productPath(productId: string | undefined, route: EditorRoute) {
  return productId ? `/products/[productId]/${route}` as const : `/products/new/${route}` as const;
}

type VolumePricesParams = Readonly<Record<string, string>>;

/** The volume prices route as a typed href: each branch names one literal route, so typed routes accept it. */
export function volumePricesHref(productId: string | undefined, params: VolumePricesParams) {
  return productId
    ? { pathname: "/products/[productId]/volume-prices", params: { ...params, productId } } as const
    : { pathname: "/products/new/volume-prices", params } as const;
}

/** «Fotos de Rojo» over «Opciones»; the typed name travels with the route because the option editor holds it, not the draft. */
export function valuePhotosHref(productId: string | undefined, valueId: string, name: string) {
  return productId
    ? { pathname: "/products/[productId]/value-photos/[valueId]", params: { productId, valueId, name } } as const
    : { pathname: "/products/new/value-photos/[valueId]", params: { valueId, name } } as const;
}
