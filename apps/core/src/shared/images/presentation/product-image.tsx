import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from "react";
import { originalPhotoUrl } from "@core/src/shared/images/application/photo-address";

type ProductImageProps = Omit<ComponentProps<"img">, "src" | "ref" | "onLoad" | "onError"> & Readonly<{
  /** Undefined draws the image without asking for anything yet. */
  url?: string;
  /** The original failed too. */
  onFailed?: () => void;
  /** It loaded, or failed for good. */
  onSettled?: () => void;
}>;

/** A product photo that asks once for the original when its sized address fails. */
export function ProductImage({ url, onFailed, onSettled, ...props }: ProductImageProps) {
  // The address whose first attempt failed, so a new address starts over.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const original = url === undefined ? undefined : originalPhotoUrl(url);
  const src = failedUrl === url ? original : url;
  const fail = () => {
    if (url !== undefined && src !== original) { setFailedUrl(url); return; }
    onFailed?.();
    onSettled?.();
  };
  // The image can load or fail before React attaches its handlers during hydration.
  const checkSettled = useEffectEvent(() => {
    if (src === undefined || !image.current?.complete) return;
    if (image.current.naturalWidth === 0) fail();
    else onSettled?.();
  });
  useEffect(() => checkSettled(), []);
  return <img {...props} ref={image} src={src} onLoad={onSettled} onError={fail} />;
}
