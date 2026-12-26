import type { RequestHandler } from "express";
import { z } from "zod";

const commitSchema = z.string().regex(/^[0-9a-f]{40}$/);

/** The deployed commit, which the publication of app updates waits for. Coolify sets SOURCE_COMMIT. */
export const versionRoute: RequestHandler = (_request, response) => {
  const commit = commitSchema.safeParse(process.env.SOURCE_COMMIT);
  response.set("Cache-Control", "no-store").json({ commit: commit.success ? commit.data : null });
};
