/** One row of a list the buyer can touch. `id` comes back with the choice. */
export type ListRow = Readonly<{ id: string; title: string; description: string | null }>;

/** A message as it leaves towards the buyer through the provider. */
export type OutgoingMessage =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "list"; text: string; button: string; sectionTitle: string; rows: readonly [ListRow, ...ListRow[]] }>;

/** What happens with one send. `in_doubt`: it may have left, so it is never repeated. */
export type SendOutcome =
  | Readonly<{ kind: "sent"; externalMessageId: string }>
  | Readonly<{ kind: "not_sent"; reason: "refused" | "disconnected" | "monthly_limit" | "window_closed" | "other"; retryable: boolean }>
  | Readonly<{ kind: "in_doubt" }>;

/** `stop`: nothing leaves a number the provider stopped. `try`: a real attempt, which is how a new handover checks again. */
export type AfterLimit = "stop" | "try";
