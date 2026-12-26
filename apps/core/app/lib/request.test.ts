import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { jsonBody, requestFile, requestJson, RequestError } from "./request";

const schema = z.object({ id: z.string() });
const answerWith = (response: () => Response) => { const fetched = vi.fn<typeof fetch>(async () => response()); vi.stubGlobal("fetch", fetched); return fetched; };
afterEach(() => vi.unstubAllGlobals());

test("returns the parsed body and rejects one that does not match the schema", async () => {
  const fetched = answerWith(() => Response.json({ id: "a" }));
  expect(await requestJson("/api/x", schema, jsonBody("POST", { n: 1 }))).toEqual({ id: "a" });
  const [, init] = fetched.mock.calls[0]!;
  expect(init).toMatchObject({ method: "POST", cache: "no-store", body: '{"n":1}' });
  expect(Object.fromEntries(init!.headers as Headers)).toEqual({ accept: "application/json", "content-type": "application/json", "x-branches": "1" });
  answerWith(() => Response.json({ other: 1 }));
  await expect(requestJson("/api/x", schema)).rejects.toThrow(z.ZodError);
  answerWith(() => new Response(null, { status: 204 }));
  expect(await requestJson("/api/x", z.null())).toBeNull();
});

test("every web request to core says that it knows branches", async () => {
  const fetched = answerWith(() => Response.json({ id: "a" }));
  await requestJson("/api/x", schema);
  await requestFile("/api/file", { headers: { Accept: "application/pdf" } });
  expect(fetched.mock.calls.map(([, init]) => (init!.headers as Headers).get("x-branches"))).toEqual(["1", "1"]);
});

test("throws the status and the body of an answer that is not correct", async () => {
  answerWith(() => Response.json({ code: "NOPE" }, { status: 409 }));
  await expect(requestJson("/api/x", schema)).rejects.toEqual(new RequestError(409, { code: "NOPE" }));
  answerWith(() => new Response("<html>", { status: 502 }));
  await expect(requestJson("/api/x", schema)).rejects.toMatchObject({ status: 502, body: null });
});

test("sends nothing and says so when the browser knows it is offline", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const fetched = answerWith(() => Response.json({ id: "a" }));
  await expect(requestJson("/api/x", schema)).rejects.toMatchObject({ status: 0 });
  expect(fetched).not.toHaveBeenCalled();
});

test("stops waiting at the time limit and when the caller cancels", async () => {
  vi.stubGlobal("fetch", vi.fn((_: string, { signal }: RequestInit) => new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))));
  await expect(requestJson("/api/x", schema, { timeoutMs: 5 })).rejects.toMatchObject({ name: "TimeoutError" });
  const controller = new AbortController();
  const cancelled = requestJson("/api/x", schema, { signal: controller.signal });
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
});

test("a successful answer whose body is cut is neither a failed fetch nor a refusal", async () => {
  answerWith(() => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError("network error")) }), { status: 201 }));
  const error = await requestJson("/api/x", schema).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(TypeError);
  expect(error).not.toBeInstanceOf(RequestError);
});
