
/** What a deletion covered, as the contract with core names it. */
export type DeletionScope = "account" | "membership" | "company";

/**
 * A deletion this phone asked for and has not finished clearing. `sent`: the answer is unknown. `deleted`: the account no
 * longer exists. It belongs to `userId`, so it never clears what another account keeps.
 */
export type DeletionMarker = Readonly<{
  userId: string;
  companyId: string | null;
  scope: DeletionScope;
  companyName: string | null;
  state: "sent" | "deleted";
}>;
