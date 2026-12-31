/** One row of a list the buyer can touch. `id` comes back with the choice. */
export type ListRow = Readonly<{ id: string; title: string; description: string | null }>;

/** A message as it leaves towards the buyer through the provider. */
export type OutgoingMessage =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "list"; text: string; button: string; rows: readonly [ListRow, ...ListRow[]] }>;
