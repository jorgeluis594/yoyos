/**
 * Publishes the JavaScript of the checked out commit as an update of the app, once the server runs
 * that commit and only if the installed APK can receive it. Run by .github/workflows/mobile-update.yml
 * and by hand with `node scripts/publish-update/publish.ts`; see docs/app-updates.md.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readServedCommit, serverCoversCommit, waitForPublication, type Publication } from "./decision.ts";

const appDir = join(import.meta.dirname, "../..");
// The same paths that start the workflow.
const appPaths = ["apps/mobile", "shared", "patches", "docs/design-tokens.json", ".github/workflows/mobile-update.yml"];
const secondsBetweenLooks = 10;
const minutesWaitingForServer = 40;
// A fetch that hangs must not outlast the wait.
const secondsForGitFetch = 60;

const needsApkText = "main necesita un APK nuevo, por este cambio de la app o por uno anterior: no se publicó como actualización.";
const appConfigSchema = z.object({ expo: z.object({ extra: z.object({ eas: z.object({ projectId: z.uuid() }) }) }) });
const runtimeSchema = z.object({ runtimeVersion: z.string().min(1) });
const publishedSchema = z.array(z.object({ group: z.string(), runtimeVersion: z.string(), platform: z.string() })).min(1);

// Only eas-cli gets the Expo token.
const expoToken = process.env.EXPO_TOKEN;
const envWithoutToken: NodeJS.ProcessEnv = { ...process.env };
delete envWithoutToken.EXPO_TOKEN;

const run = (command: string, args: string[], env: NodeJS.ProcessEnv = envWithoutToken, timeout?: number) =>
  execFileSync(command, args, { cwd: appDir, env, timeout, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] }).trim();
const git = (...args: string[]) => run("git", args);
const isAncestor = (ancestor: string, descendant: string) => {
  try {
    git("merge-base", "--is-ancestor", ancestor, descendant);
    return true;
  } catch {
    return false;
  }
};

function report(outcome: Publication | "server_timeout" | "remote_unreachable", title: string, details: Record<string, string>) {
  const lines = Object.entries(details).map(([name, value]) => `- ${name}: ${value}`);
  console.log([title, ...lines].join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${title}\n\n${lines.join("\n")}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `outcome=${outcome}\n`);
  if (process.env.GITHUB_ACTIONS) console.log(`::${["needs_apk", "server_timeout", "remote_unreachable"].includes(outcome) ? "error" : "notice"} title=${title}::${lines.join("%0A")}`);
}

async function servedCommit(coreUrl: string): Promise<string | null> {
  try {
    const response = await fetch(`${coreUrl}/version`, { signal: AbortSignal.timeout(secondsBetweenLooks * 1000) });
    return response.ok ? readServedCommit(await response.json()) : null;
  } catch {
    return null;
  }
}

async function main(): Promise<number> {
  const appConfig = appConfigSchema.safeParse(JSON.parse(readFileSync(join(appDir, "app.json"), "utf8")));
  if (!appConfig.success) {
    console.error("Falta el id del proyecto de Expo: complete expo.extra.eas.projectId en apps/mobile/app.json. No se publicó nada.");
    return 1;
  }
  // Expo's CLI does not load .env files when it publishes. Variables already set win.
  process.loadEnvFile(join(appDir, ".env.production"));
  Object.assign(envWithoutToken, { EXPO_PUBLIC_CORE_URL: process.env.EXPO_PUBLIC_CORE_URL, NODE_ENV: "production" });
  const coreUrl = z.url().parse(process.env.EXPO_PUBLIC_CORE_URL).replace(/\/$/, "");
  const channel = process.env.ANDROID_APPLICATION_ID ? "test" : "production";
  const commit = git("rev-parse", "HEAD");
  const installedApkRuntime = process.env.MOBILE_APK_RUNTIME?.trim() || null;
  const { runtimeVersion: runtime } = runtimeSchema.parse(JSON.parse(run("node_modules/.bin/expo-updates", ["runtimeversion:resolve", "--platform", "android"])));
  const details = { Commit: commit, Runtime: runtime, "Runtime del APK instalado": installedApkRuntime ?? "(sin registrar)" };

  const deadline = Date.now() + minutesWaitingForServer * 60_000;
  const publication = await waitForPublication({
    runtime,
    installedApkRuntime,
    refreshMain: () => { run("git", ["fetch", "--quiet", "origin", "main"], envWithoutToken, secondsForGitFetch * 1000); },
    newerAppChangeOnMain: () => git("log", "--format=%H", `${commit}..origin/main`, "--", ...appPaths.map((path) => `:(top)${path}`)) !== "",
    serverCoversCommit: async () => serverCoversCommit(await servedCommit(coreUrl), commit, isAncestor),
    timedOut: () => Date.now() >= deadline,
    pause: () => new Promise((resolve) => setTimeout(resolve, secondsBetweenLooks * 1000)),
  });

  if (publication === "server_timeout") {
    report(publication, `El servidor no llegó a este commit en ${minutesWaitingForServer} minutos: no se publicó nada`, details);
    return 1;
  }
  if (publication === "remote_unreachable") {
    report(publication, `No se pudo traer main del repositorio en ${minutesWaitingForServer} minutos: no se publicó nada`, details);
    return 1;
  }
  if (publication === "superseded") {
    report(publication, "Hay un cambio de la app más nuevo en main: lo publica su propia ejecución", details);
    return 0;
  }
  if (publication === "needs_apk") {
    report(publication, needsApkText, details);
    return 1;
  }
  const message = `${commit.slice(0, 7)} ${git("log", "-1", "--format=%s", commit)}`;
  const answer = run("pnpm", ["dlx", "eas-cli@28.5.0", "update", "--platform", "android", "--channel", channel, "--environment", "production", "--message", message, "--json", "--non-interactive"],
    { ...envWithoutToken, ...(expoToken ? { EXPO_TOKEN: expoToken } : {}) });
  const updates = publishedSchema.parse(JSON.parse(answer));
  if (updates.some((update) => update.runtimeVersion !== runtime)) {
    console.error(`Lo publicado tiene otro runtime (${updates[0].runtimeVersion}) que el calculado (${runtime}).`);
    return 1;
  }
  report(publication, `Actualización publicada en el canal ${channel}`, { ...details, "Grupo de la actualización": updates[0].group });
  return 0;
}

process.exitCode = await main();
