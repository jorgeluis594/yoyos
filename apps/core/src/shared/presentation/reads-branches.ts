import { branchesHeader } from "@shared/contracts/branches";

/** Whether the client knows branches. Without the header, core takes it for an installed app. */
export function readsBranches(request: Readonly<{ header(name: string): string | undefined }>): boolean {
  return request.header(branchesHeader) === "1";
}
