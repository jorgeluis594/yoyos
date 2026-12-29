/** A person's name as a record shows it. The empty string is only how it is stored and sent for a deleted account. */
export type PersonName = Readonly<{ kind: "known"; name: string } | { kind: "deleted" }>;

export const personName = (value: string): PersonName => value === "" ? { kind: "deleted" } : { kind: "known", name: value };
