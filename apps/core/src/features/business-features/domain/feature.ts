/** A switchable feature of a business. Only `defineFeature` creates one; the pattern is the one the table checks. */
export type FeatureKey = string & { readonly __brand: "FeatureKey" };

export function defineFeature(name: string): FeatureKey {
  if (!/^[a-z][a-z0-9_]{0,59}$/.test(name)) throw new Error(`Invalid feature name: ${name}`);
  return name as FeatureKey;
}

/** The closed list of features. Empty until the first real one. */
export const declaredFeatures: readonly FeatureKey[] = [];
