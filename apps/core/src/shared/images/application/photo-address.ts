export type PhotoSize = "small" | "large";

export const photoWidths: Readonly<Record<PhotoSize, number>> = { small: 400, large: 1200 };

// The only place that writes the resize options: each photo and size pair counts against the monthly limit.
const resizeSegment = (size: PhotoSize) => `/cdn-cgi/image/width=${photoWidths[size]},fit=scale-down,format=auto,onerror=redirect`;

/** The address that asks for the photo at this size: the resize segment goes right after the origin, before any path prefix. */
export function sizedPhotoUrl(originalUrl: string, size: PhotoSize): string {
  const { origin, pathname } = new URL(originalUrl);
  return `${origin}${resizeSegment(size)}${pathname}`;
}

/** The inverse of `sizedPhotoUrl`; any other text comes back unchanged, an address another site resized included. */
export function originalPhotoUrl(url: string): string {
  const [, origin, path] = /^(https?:\/\/[^/?#]+)(\/.*)$/.exec(url) ?? [];
  if (!origin || !path) return url;
  const segment = [resizeSegment("small"), resizeSegment("large")].find((candidate) => path.startsWith(`${candidate}/`));
  return segment ? `${origin}${path.slice(segment.length)}` : url;
}
