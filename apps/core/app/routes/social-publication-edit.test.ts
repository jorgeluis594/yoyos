import { afterEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { action, loader } from "@core/app/routes/social-publication-edit";
import { access, context, detail, loaderArgs, postOf, publicationFields, publicationId } from "@core/app/routes/social-publication-test-support";

afterEach(() => vi.restoreAllMocks());

const base = `http://localhost/es-PE/social-publications/${publicationId}`;
const params = { publicationId };
const run = (fields: Record<string, string>, query = "") => action({ request: postOf(`${base}${query}`, fields), context, params } as never) as Promise<Response | object>;
const body = (extra: object = {}) => JSON.stringify({ ...publicationFields, ...extra });

test("the edit loader returns the detail with Lima's day and minute, and the page the seller came from", async () => {
  const get = vi.spyOn(socialPublications, "get").mockResolvedValue({ success: true, data: detail({ products: [{ id: "00000000-0000-4000-8000-0000000000b1" as never, name: "Casaca Denver" }] }) });
  vi.spyOn(socialPublications, "now").mockReturnValue({ day: "2026-12-01", time: "09:15" });
  const result = await loader(loaderArgs(`${base}?page=2`, params));
  expect(get).toHaveBeenCalledWith({ id: publicationId }, access);
  expect(result).toMatchObject({ base: "/es-PE/social-publications", page: 2, today: "2026-12-01", publication: { id: publicationId, startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120, products: [{ name: "Casaca Denver" }] } });
  expect((await loader(loaderArgs(`${base}?page=abc`, params))).page).toBe(1);
});

test("the edit loader shows Esta publicación ya no existe for an unknown id", async () => {
  vi.spyOn(socialPublications, "get").mockResolvedValue({ success: true, data: null });
  expect((await loader(loaderArgs(base, params))).publication).toBeNull();
});

test("the edit loader logs a persistence failure and answers 503", async () => {
  vi.spyOn(socialPublications, "get").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  await expect(loader(loaderArgs(base, params))).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "social_publication_read_failed", companyId: access.companyId, operation: "get", errorCode: "PERSISTENCE_UNAVAILABLE" }), "social_publication_read_failed");
});

test("the edit loader does not log again a stored-data failure the parser already logged", async () => {
  vi.spyOn(socialPublications, "get").mockResolvedValue({ success: false, error: { code: "INVALID_STORED_DATA", message: "bad", publicationId: publicationId as never } });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  await expect(loader(loaderArgs(base, params))).rejects.toMatchObject({ status: 503 });
  expect(error).not.toHaveBeenCalled();
});

test("the edit action redirects to the page the seller came from with notice saved", async () => {
  const edit = vi.spyOn(socialPublications, "edit").mockResolvedValue({ success: true, data: undefined as never });
  const response = await run({ publication: body() }, "?page=2") as Response;
  expect(edit).toHaveBeenCalledWith({ id: publicationId, ...publicationFields }, access);
  expect(response.headers.get("Location")).toBe("/es-PE/social-publications?page=2&notice=saved");
  expect(((await run({ publication: body() })) as Response).headers.get("Location")).toBe("/es-PE/social-publications?notice=saved");
});

test("the edit action of a publication deleted elsewhere answers not found as data, not as an error response", async () => {
  vi.spyOn(socialPublications, "edit").mockResolvedValue({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND", message: "gone" } });
  const answer = await run({ publication: body() });
  expect(answer).not.toBeInstanceOf(Response);
  expect(answer).toEqual({ code: "SOCIAL_PUBLICATION_NOT_FOUND" });
});

test("the edit action answers invalid for a malformed publication field without calling the use case", async () => {
  const edit = vi.spyOn(socialPublications, "edit");
  expect(await run({ publication: body({ id: publicationId }) })).toEqual({ code: "INVALID_SOCIAL_PUBLICATION" });
  expect(await run({ publication: "[" })).toEqual({ code: "INVALID_SOCIAL_PUBLICATION" });
  expect(edit).not.toHaveBeenCalled();
});

test("the edit action answers a future start with its issue", async () => {
  vi.spyOn(socialPublications, "edit").mockResolvedValue({ success: false, error: { code: "INVALID_SOCIAL_PUBLICATION", message: "x", issue: "FUTURE_START", field: "startedAt" } });
  expect(await run({ publication: body() })).toEqual({ code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START", field: "startedAt" });
});

test("the delete action redirects to the same page with notice deleted", async () => {
  const remove = vi.spyOn(socialPublications, "delete").mockResolvedValue({ success: true, data: undefined as never });
  const response = await run({ intent: "delete" }, "?page=2") as Response;
  expect(remove).toHaveBeenCalledWith({ id: publicationId }, access);
  expect(response.headers.get("Location")).toBe("/es-PE/social-publications?page=2&notice=deleted");
});

test("the delete action of an already deleted publication redirects with notice already-deleted", async () => {
  vi.spyOn(socialPublications, "delete").mockResolvedValue({ success: false, error: { code: "SOCIAL_PUBLICATION_NOT_FOUND", message: "gone" } });
  expect(((await run({ intent: "delete" })) as Response).headers.get("Location")).toBe("/es-PE/social-publications?notice=already-deleted");
});

test("the delete action answers a persistence failure as data", async () => {
  vi.spyOn(socialPublications, "delete").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  expect(await run({ intent: "delete" })).toEqual({ code: "PERSISTENCE_UNAVAILABLE" });
});
