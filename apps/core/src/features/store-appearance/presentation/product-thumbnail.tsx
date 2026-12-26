import { useState, type CSSProperties } from "react";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";

type ProductThumbnailProps = Readonly<{ name: string; url: string | null }>;

/** Size and shape come from the active theme; the fallbacks are a neutral square block. */
const frame: CSSProperties = {
  width: "var(--store-thumb-width, 3.5rem)",
  alignSelf: "var(--store-thumb-align, auto)",
  aspectRatio: "var(--store-thumb-ratio, 1 / 1)",
  borderRadius: "var(--store-thumb-radius, 0.375rem)",
  border: "var(--store-thumb-border, none)",
  filter: "var(--store-thumb-filter, none)",
  backgroundColor: "var(--thumbnail-surface, var(--muted))",
};

/** The product's photo, or its initial when it has none or the photo fails to load; never a broken image. */
export function ProductThumbnail({ name, url }: ProductThumbnailProps) {
  // A new photo gets a new attempt: the failure belongs to one URL.
  return <Thumbnail key={url ?? ""} name={name} url={url} />;
}

function Thumbnail({ name, url }: ProductThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const showPhoto = url !== null && !failed;
  return <div data-slot="product-thumbnail" style={frame} className="grid shrink-0 place-items-center overflow-hidden">
    {showPhoto
      ? <ProductImage url={url} alt="" loading="lazy" className="size-full object-cover" onFailed={() => setFailed(true)} />
      : <span aria-hidden="true" className="font-semibold text-muted-foreground" style={{ fontSize: "calc(var(--store-thumb-width, 3.5rem) * 0.4)" }}>{name.trim().charAt(0).toUpperCase()}</span>}
  </div>;
}
