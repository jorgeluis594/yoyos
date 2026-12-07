import type { ReadyAccess } from "@mobile/features/users/application/user-access";

export type ReaderAccountHooks = Readonly<{
  onSignedIn: (access: ReadyAccess) => void | Promise<void>;
  onSignedOut: () => void | Promise<void>;
}>;

let bound: ReaderAccountHooks | null = null;

/** The reader's account hooks. They are bound by `payment-reader.ts`, which needs the auth module and so cannot be imported by it. */
export const readerAccountHooks: ReaderAccountHooks = {
  onSignedIn: (access) => bound?.onSignedIn(access),
  onSignedOut: () => bound?.onSignedOut(),
};

export function bindReaderAccountHooks(hooks: ReaderAccountHooks): void {
  bound = hooks;
}
