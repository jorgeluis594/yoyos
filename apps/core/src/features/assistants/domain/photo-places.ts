/**
 * Where a product photo sits, as the agent reads it. Slice 1 produces only general photos; value placements are added with the value photos (T13).
 */
export type PhotoPlacement = Readonly<{ kind: "general"; position: number }>;

const ordinals = (position: number) => `${position + 1}.ª`;

/** «1.ª foto general (principal)», «2.ª foto general»: the position is 0-based, the first general photo is the principal one. */
export function placeLabel(placement: PhotoPlacement): string {
  return `${ordinals(placement.position)} foto general${placement.position === 0 ? " (principal)" : ""}`;
}

/** The photos in gallery order: general photos by position. */
export function orderPhotos<T extends Readonly<{ placement: PhotoPlacement }>>(photos: readonly T[]): T[] {
  return [...photos].sort((a, b) => a.placement.position - b.placement.position);
}
