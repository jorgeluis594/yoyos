import { z } from "zod";

export type PublicationFacts = Readonly<{
  newerAppChangeOnMain: boolean;
  runtime: string;
  installedApkRuntime: string | null;
  serverHasCommit: boolean;
}>;
export type Publication = "superseded" | "needs_apk" | "wait_for_server" | "publish";

export function decidePublication(facts: PublicationFacts): Publication {
  if (facts.newerAppChangeOnMain) return "superseded";
  if (facts.runtime !== facts.installedApkRuntime) return "needs_apk";
  return facts.serverHasCommit ? "publish" : "wait_for_server";
}

/** Deployments overlap for a moment, so one matching answer is not enough. */
export const matchingAnswersNeeded = 3;

const versionSchema = z.object({ commit: z.string().regex(/^[0-9a-f]{40}$/).nullable() });

/** The commit in the body of `GET /version`; a malformed or unknown answer is null. */
export function readServedCommit(body: unknown): string | null {
  const parsed = versionSchema.safeParse(body);
  return parsed.success ? parsed.data.commit : null;
}

export type IsAncestor = (ancestor: string, descendant: string) => boolean;

/** The server runs the commit itself, or a later one of main. */
export function serverCoversCommit(served: string | null, commit: string, isAncestor: IsAncestor): boolean {
  if (served === null) return false;
  return served === commit || (isAncestor(commit, served) && isAncestor(served, "origin/main"));
}
