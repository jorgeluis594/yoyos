/** The general sales tax (IGV) is 18 %: the base is the total over 1.18 rounded half up to the cent, and the tax is what is left, so they always add up. */
export function splitTaxIncluded(totalCents: bigint): Readonly<{ baseCents: bigint; taxCents: bigint }> {
  const baseCents = (200n * totalCents + 118n) / 236n;
  return { baseCents, taxCents: totalCents - baseCents };
}
