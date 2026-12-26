import { useEffect, useRef, useState } from "react";
import { cn } from "@core/app/lib/utils";

type ProductPhotoProps = Readonly<{ name: string; url: string | null; className?: string }>;

/** The product's photo, or its initial when it has none or the photo fails to load. */
export function ProductPhoto({ name, url, className }: ProductPhotoProps) {
  // A new photo gets a new attempt: the failure belongs to one address.
  return <Photo key={url ?? ""} name={name} url={url} className={className} />;
}

function Photo({ name, url, className }: ProductPhotoProps) {
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // The image can fail before React attaches `onError`.
  useEffect(() => { if (image.current?.complete && image.current.naturalWidth === 0) setFailed(true); }, []);
  return <span className={cn("grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground", className)}>
    {url !== null && !failed
      ? <img ref={image} src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} />
      : <span aria-hidden="true" className="text-xl font-semibold">{name.trim().charAt(0).toUpperCase()}</span>}
  </span>;
}
