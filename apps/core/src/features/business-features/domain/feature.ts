/** A switchable feature of a business. Only `defineFeature` creates one; the pattern is the one the table checks. */
export type FeatureKey = string & { readonly __brand: "FeatureKey" };

export function defineFeature(name: string): FeatureKey {
  if (!/^[a-z][a-z0-9_]{0,59}$/.test(name)) throw new Error(`Invalid feature name: ${name}`);
  return name as FeatureKey;
}

/** «Venta en tienda»: the counter sale and its cash register, one feature. */
export const inStoreSalesFeature = defineFeature("in_store_sales");

/** «Sucursales y almacenes»: several places to sell from and to keep the goods in. */
export const branchesFeature = defineFeature("branches_and_warehouses");

/** «Historial de WhatsApp»: the last month of conversations, stored without being processed. */
export const whatsappHistoryFeature = defineFeature("whatsapp_history");

/** «Respuestas automáticas»: Yoyos answers the buyer on WhatsApp up to the checkout link. */
export const automaticRepliesFeature = defineFeature("automatic_replies");

/** The business's WhatsApp number connected through the provider's official API. The key identifies the feature for the person who runs the command. */
export const messagingConnectionFeature = defineFeature("official_whatsapp");

/** The closed list of features. */
export const declaredFeatures: readonly FeatureKey[] = [inStoreSalesFeature, branchesFeature, whatsappHistoryFeature, automaticRepliesFeature, messagingConnectionFeature];
