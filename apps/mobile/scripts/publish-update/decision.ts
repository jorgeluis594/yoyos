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

export type Waiting = Readonly<{
  runtime: string;
  installedApkRuntime: string | null;
  /** Brings `origin/main` up to date; it throws when the remote does not answer. */
  refreshMain: () => void;
  newerAppChangeOnMain: () => boolean;
  serverCoversCommit: () => Promise<boolean>;
  timedOut: () => boolean;
  pause: () => Promise<void>;
}>;

/** Looks until there is something to say. A failed refresh is «not yet», not the end of the publication. */
export async function waitForPublication(waiting: Waiting): Promise<Exclude<Publication, "wait_for_server"> | "server_timeout" | "remote_unreachable"> {
  let matches = 0;
  let everRefreshed = false;
  for (;;) {
    let refreshed = true;
    try {
      waiting.refreshMain();
    } catch {
      refreshed = false;
    }
    everRefreshed ||= refreshed;
    matches = refreshed && (await waiting.serverCoversCommit()) ? matches + 1 : 0;
    if (refreshed) {
      const publication = decidePublication({
        newerAppChangeOnMain: waiting.newerAppChangeOnMain(),
        runtime: waiting.runtime,
        installedApkRuntime: waiting.installedApkRuntime,
        serverHasCommit: matches >= matchingAnswersNeeded,
      });
      if (publication !== "wait_for_server") return publication;
    }
    if (waiting.timedOut()) return everRefreshed ? "server_timeout" : "remote_unreachable";
    await waiting.pause();
  }
}

/** What eas-cli builds the update with: it reads no .env file, so every public variable of the app goes by hand. */
export function publicEnvironment(env: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith("EXPO_PUBLIC_"))), NODE_ENV: "production" };
}
