import { automaticRepliesHeader } from "@shared/contracts/automatic-replies";

/** Whether the client reads `askedByYoyos`. Without the header, core answers what installed apps parse. */
export function readsAutomaticReplies(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(automaticRepliesHeader) === "1";
}
