type Counted = Readonly<{ name: string; count: number }>;

/** The order of the category row and of the home sections: more offered products first, then A–Z ignoring accents and case. */
export function byCountThenName(a: Counted, b: Counted): number {
  return b.count - a.count || a.name.localeCompare(b.name, "es", { sensitivity: "base" });
}
