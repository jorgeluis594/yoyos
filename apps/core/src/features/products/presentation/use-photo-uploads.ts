import { useCallback, useEffect, useRef, useState } from "react";
import { uploadImageFile } from "@core/src/shared/images/presentation/client";
import { photoUploadSettings } from "@shared/product-photos";

/** The file the seller chose and the preview shown while it uploads. */
export type LocalPhoto = Readonly<{ file: File; previewUrl: string | null }>;
export type UploadOutcome = Readonly<{ imageId: string; url: string }> | Readonly<{ code: string; status?: number }>;
/** Whoever owns photo fields hears about the uploads of the keys it holds; keys it does not hold are ignored. */
export type UploadListener = Readonly<{
  started: (key: string, previewUrl: string | null) => void;
  settled: (key: string, outcome: UploadOutcome) => void;
}>;

type Attempt = Readonly<{ controller: AbortController; timer: ReturnType<typeof setTimeout> }>;

/**
 * The upload queue of one product form: 2 jobs at a time and 2 minutes each, shared by the «Fotos» field and every value's photos.
 * Photos are addressed by key, so the queue never knows which field a photo lives in.
 */
export function usePhotoUploads() {
  const locals = useRef(new Map<string, LocalPhoto>());
  const waiting = useRef<string[]>([]);
  const attempts = useRef(new Map<string, Attempt>());
  const listeners = useRef(new Set<UploadListener>());
  const sequence = useRef(0);
  const [previews, setPreviews] = useState<Readonly<Record<string, LocalPhoto>>>({});

  const newKey = useCallback(() => `photo-${(sequence.current += 1)}`, []);

  const subscribe = useCallback((listener: UploadListener) => {
    listeners.current.add(listener);
    return () => { listeners.current.delete(listener); };
  }, []);

  const release = useCallback((key: string) => {
    const attempt = attempts.current.get(key);
    if (attempt) { clearTimeout(attempt.timer); attempt.controller.abort(); attempts.current.delete(key); }
    waiting.current = waiting.current.filter((other) => other !== key);
    const local = locals.current.get(key);
    if (local?.previewUrl) URL.revokeObjectURL(local.previewUrl);
    locals.current.delete(key);
    setPreviews((current) => Object.fromEntries(Object.entries(current).filter(([other]) => other !== key)));
    // A freed place goes to the next photo in line.
    if (attempt) pump();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const settle = useCallback((key: string, attempt: Attempt, outcome: UploadOutcome) => {
    if (attempts.current.get(key) !== attempt) return;
    clearTimeout(attempt.timer);
    attempts.current.delete(key);
    listeners.current.forEach((listener) => listener.settled(key, outcome));
    pump();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function begin(key: string) {
    const local = locals.current.get(key);
    if (!local) return;
    listeners.current.forEach((listener) => listener.started(key, local.previewUrl));
    const controller = new AbortController();
    const attempt: Attempt = {
      controller,
      timer: setTimeout(() => {
        if (attempts.current.get(key) !== attempt) return;
        controller.abort();
        settle(key, attempt, { code: "TIMEOUT" });
      }, photoUploadSettings.timeoutMs),
    };
    attempts.current.set(key, attempt);
    void uploadImageFile(local.file, { signal: controller.signal }).then((result) =>
      settle(key, attempt, result.success ? { imageId: result.data.id, url: result.data.url } : result.error));
  }

  function pump() {
    while (attempts.current.size < photoUploadSettings.concurrency && waiting.current.length > 0) begin(waiting.current.shift()!);
  }

  /** Keeps the chosen file under its key (also for a photo that will never upload, like an oversized one, so its name and preview show). */
  const register = useCallback((key: string, file: File) => {
    const local: LocalPhoto = { file, previewUrl: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null };
    locals.current.set(key, local);
    setPreviews((current) => ({ ...current, [key]: local }));
  }, []);

  /** Puts a registered photo in line; running it as soon as a place is free. */
  const enqueue = useCallback((key: string) => {
    if (!locals.current.has(key) || waiting.current.includes(key) || attempts.current.has(key)) return;
    waiting.current.push(key);
    pump();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { waiting.current = []; for (const key of [...locals.current.keys()]) release(key); }, [release]);

  return { previews, newKey, subscribe, register, enqueue, release };
}

export type PhotoUploads = ReturnType<typeof usePhotoUploads>;
