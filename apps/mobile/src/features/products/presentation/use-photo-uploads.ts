import { useCallback, useEffect, useMemo, useRef } from "react";
import { imageUploadLimits } from "@shared/contracts/images";
import { failUpload, finishUpload, photoUploadSettings, startUpload, uploadFailure, type PhotoFailure, type PhotoField } from "@shared/product-photos";
import type { Result } from "@shared/result";
import { fitJpeg } from "@mobile/shared/infrastructure/jpeg-fitting";

export type PhotoAsset = Readonly<{ uri: string; width: number; height: number }>;
export type UploadAnswer = Result<Readonly<{ id: string; url: string }>, Readonly<{ code: string; message: string; http?: Readonly<{ status: number }> }>>;
export type Upload = (uri: string, options: Readonly<{ signal: AbortSignal }>) => Promise<UploadAnswer>;
export type Prepare = (asset: PhotoAsset) => Promise<Result<string, Readonly<{ message: string }>>>;
type Job = { controller: AbortController; timer: ReturnType<typeof setTimeout> | null };

const bounds = { maxSide: imageUploadLimits.maxSide, maxPixels: imageUploadLimits.maxPixels, maxBytes: imageUploadLimits.maxBytes } as const;
export const prepareJpeg: Prepare = (asset) => fitJpeg(asset.uri, asset.width, asset.height, bounds);

type Queue = Readonly<{
  /** Remembers the file of a new photo so its upload can start and, later, be retried. */
  register: (key: string, asset: PhotoAsset) => void;
  previewOf: (key: string) => string | null;
  /** Forgets the file of a photo that left the form. */
  forget: (key: string) => void;
  stop: (key: string) => void;
  /** Aborts every job and forgets every file: the form was reloaded or left. */
  clear: () => void;
  /** Starts waiting photos while a place is free. */
  pump: () => void;
}>;

/**
 * The upload queue of one product form: two jobs at a time, a two-minute timeout per job, abort and file preparation, for the product's own
 * photos and for every option value alike. Photos are addressed by key; the form says which keys wait and where an answer goes.
 */
export function usePhotoUploads({ upload, prepare = prepareJpeg, apply, waiting }: {
  upload: Upload;
  prepare?: Prepare;
  /** Applies the change to the photo of `key`, wherever the form holds it. */
  apply: (key: string, change: (field: PhotoField) => PhotoField) => void;
  /** Keys of the photos that wait for a place, in the order they should start. */
  waiting: () => readonly string[];
}): Queue {
  const assets = useRef(new Map<string, PhotoAsset>());
  const attempts = useRef(new Map<string, number>());
  const jobs = useRef(new Map<string, Job>());
  const mounted = useRef(true);
  const uploadRef = useRef(upload);
  const prepareRef = useRef(prepare);
  const applyRef = useRef(apply);
  const waitingRef = useRef(waiting);
  const pumpRef = useRef<() => void>(() => {});
  useEffect(() => { uploadRef.current = upload; prepareRef.current = prepare; applyRef.current = apply; waitingRef.current = waiting; });

  const stop = useCallback((key: string) => {
    const job = jobs.current.get(key);
    if (!job) return;
    jobs.current.delete(key);
    if (job.timer) clearTimeout(job.timer);
    job.controller.abort();
  }, []);

  const fail = useCallback((key: string, reason: Readonly<{ failure: PhotoFailure; retryable: boolean }>) => { applyRef.current(key, (field) => failUpload(field, key, reason)); }, []);

  const run = useCallback(async (key: string) => {
    const job: Job = { controller: new AbortController(), timer: null };
    jobs.current.set(key, job);
    const asset = assets.current.get(key);
    const attempt = attempts.current.get(key) ?? 0;
    attempts.current.set(key, attempt + 1);
    applyRef.current(key, (field) => startUpload(field, key, Date.now(), asset?.uri ?? null));
    try {
      if (!asset) { fail(key, { failure: "file_gone", retryable: false }); return; }
      let uri: string;
      try {
        const prepared = await prepareRef.current(asset);
        if (jobs.current.get(key) !== job) return;
        if (!prepared.success) { fail(key, { failure: "prepare", retryable: false }); return; }
        uri = prepared.data;
      } catch {
        if (jobs.current.get(key) === job) fail(key, { failure: attempt > 0 ? "file_gone" : "prepare", retryable: false });
        return;
      }
      // The timeout settles the photo itself, so a transport that never answers cannot keep the photo uploading or hold its slot.
      job.timer = setTimeout(() => {
        if (jobs.current.get(key) !== job) return;
        jobs.current.delete(key);
        job.controller.abort();
        fail(key, { failure: "connection", retryable: true });
        pumpRef.current();
      }, photoUploadSettings.timeoutMs);
      const result = await uploadRef.current(uri, { signal: job.controller.signal });
      // A cancelled or replaced job ignores its late answer.
      if (jobs.current.get(key) !== job) return;
      if (result.success) applyRef.current(key, (field) => finishUpload(field, key, { imageId: result.data.id, url: result.data.url }));
      else if (result.error.code === "ABORTED") return;
      else fail(key, uploadFailure({ code: result.error.code, ...(result.error.http ? { status: result.error.http.status } : {}) }));
    } finally {
      if (job.timer) clearTimeout(job.timer);
      if (jobs.current.get(key) === job) jobs.current.delete(key);
      pumpRef.current();
    }
  }, [fail]);

  const pump = useCallback(() => {
    if (!mounted.current) return;
    for (const key of waitingRef.current()) {
      if (jobs.current.size >= photoUploadSettings.concurrency) return;
      if (!jobs.current.has(key)) void run(key);
    }
  }, [run]);
  useEffect(() => { pumpRef.current = pump; });

  useEffect(() => {
    mounted.current = true;
    const running = jobs.current;
    return () => { mounted.current = false; for (const key of [...running.keys()]) stop(key); };
  }, [stop]);

  const clear = useCallback(() => {
    for (const key of [...jobs.current.keys()]) stop(key);
    assets.current.clear();
    attempts.current.clear();
  }, [stop]);
  const register = useCallback((key: string, asset: PhotoAsset) => { assets.current.set(key, asset); }, []);
  const previewOf = useCallback((key: string) => assets.current.get(key)?.uri ?? null, []);
  const forget = useCallback((key: string) => { assets.current.delete(key); }, []);

  return useMemo(() => ({ register, previewOf, forget, stop, clear, pump }), [register, previewOf, forget, stop, clear, pump]);
}
