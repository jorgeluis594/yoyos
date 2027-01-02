import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";

export type ImageTextError = Readonly<{ code: "UNREADABLE_IMAGE" | "IMAGE_TEXT_TIMEOUT" | "IMAGE_TEXT_UNAVAILABLE"; message: string }>;
export type ReadImageText = (bytes: Uint8Array, signal?: AbortSignal) => Promise<Result<string, ImageTextError>>;

type Outcome = Readonly<{ result: Result<string, ImageTextError>; processEnded: boolean }>;
const answerSchema = z.union([z.object({ id: z.number(), text: z.string() }), z.object({ id: z.number(), failed: z.literal(true) })]);

const unreadable = { code: "UNREADABLE_IMAGE", message: "Unreadable image" } as const;
const timedOut = { code: "IMAGE_TEXT_TIMEOUT", message: "Reading the text of the image took too long" } as const;
const unavailable = { code: "IMAGE_TEXT_UNAVAILABLE", message: "The image text reader is unavailable" } as const;
const failed = (error: ImageTextError, processEnded = false): Outcome => ({ result: err(error), processEnded });

/** Grey, normalized and at most 1,080 px wide: what the engine needs, and a bound to its memory. */
async function prepare(bytes: Uint8Array) {
  return sharp(bytes, { limitInputPixels: 24_000_000 }).rotate().flatten({ background: "#ffffff" })
    .resize({ width: 1080, withoutEnlargement: true }).greyscale().normalize().png().toBuffer();
}

/**
 * One child process, one photo at a time. `timeoutMs` counts from the request, so it includes waiting for the turn; a photo that passes it while being
 * read kills the child. The next photo starts another, and an idle child is closed to give its memory back.
 */
export function createImageTextReader(options: Readonly<{ processPath?: string; timeoutMs?: number; idleMs?: number }> = {}) {
  const processPath = options.processPath ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "image-text-process.mjs");
  const timeoutMs = options.timeoutMs ?? 8_000;
  const idleMs = options.idleMs ?? 5 * 60_000;
  let child: ChildProcess | undefined;
  let idle: NodeJS.Timeout | undefined;
  let turn: Promise<unknown> = Promise.resolve();
  let lastId = 0;

  function close() {
    clearTimeout(idle);
    child?.kill("SIGKILL");
    child = undefined;
  }

  function start() {
    // No Node arguments and no environment: it loads no loader and receives no credential of the worker.
    const started = fork(processPath, [], { execArgv: [], env: {}, serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const forget = () => { if (child === started) child = undefined; };
    started.on("exit", forget);
    started.on("error", forget);
    started.unref();
    return started;
  }

  function ask(image: Buffer, remainingMs: number, signal?: AbortSignal): Promise<Outcome> {
    return new Promise((resolve) => {
      let current: ChildProcess;
      try { current = child ??= start(); } catch { return resolve(failed(unavailable, true)); }
      const id = ++lastId;
      const finish = (outcome: Outcome) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        current.off("message", answered).off("exit", ended).off("error", ended);
        resolve(outcome);
      };
      const stop = () => { close(); finish(failed(timedOut, true)); };
      const ended = () => finish(failed(unavailable, true));
      const answered = (message: unknown) => {
        const answer = answerSchema.safeParse(message);
        if (!answer.success || answer.data.id !== id) return;
        finish("text" in answer.data ? { result: ok(answer.data.text), processEnded: false } : failed(unreadable));
      };
      const timer = setTimeout(stop, remainingMs);
      signal?.addEventListener("abort", stop, { once: true });
      current.on("message", answered).on("exit", ended).on("error", ended);
      current.send({ id, image }, (error) => { if (error) finish(failed(unavailable, true)); });
    });
  }

  /** Waits for the previous photo, at most for what is left of this one's time. */
  async function inTurn(image: Buffer, deadline: number, signal?: AbortSignal): Promise<Outcome> {
    const previous = turn;
    const own = Promise.withResolvers<void>();
    turn = previous.then(() => own.promise);
    let timer: NodeJS.Timeout | undefined;
    try {
      const free = await Promise.race([previous.then(() => true), new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now())); })]);
      if (!free || signal?.aborted || Date.now() >= deadline) return failed(timedOut);
      clearTimeout(idle);
      const outcome = await ask(image, deadline - Date.now(), signal);
      clearTimeout(idle);
      idle = setTimeout(close, idleMs).unref();
      return outcome;
    } finally {
      clearTimeout(timer);
      own.resolve();
    }
  }

  const read: ReadImageText = async (bytes, signal) => {
    const startedAt = performance.now();
    const deadline = Date.now() + timeoutMs;
    let image: Buffer | null = null;
    try { image = await prepare(bytes); } catch { /* answered below */ }
    const { result, processEnded } = image ? await inTurn(image, deadline, signal) : failed(unreadable);
    if (!result.success) log.warn({ event: "image_text_failed", errorCode: result.error.code, processEnded, durationMs: Math.round(performance.now() - startedAt) }, "image_text_failed");
    return result;
  };

  return { read, close };
}

export const readImageText: ReadImageText = createImageTextReader().read;
