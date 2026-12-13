import type { NameMatchRules } from "@core/src/features/orders/domain/name-match";

/** Words of a Peruvian full name that join other words and never identify a person. */
export const peruNameMatchRules: NameMatchRules = { particles: new Set(["de", "del", "la", "las", "los", "y", "e"]) };
