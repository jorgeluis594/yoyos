import { afterEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { action, loader } from "@core/app/routes/social-publication-new";
import { access, context, loaderArgs, postOf, publicationFields, publicationId } from "@core/app/routes/social-publication-test-support";

afterEach(() => vi.restoreAllMocks());

const url = "http://localhost/es-PE/social-publications/new";
const run = (fields: Record<string, string>) => action({ request: postOf(url, fields), context, params: {} } as never);
const body = (extra: object = {}) => JSON.stringify({ id: publicationId, ...publicationFields, ...extra });
const saved = { success: true as const, data: { id: publicationId as never, startedAt: new Date("2026-12-01T01:00:00.000Z") } as never };

test("the new loader returns core's Lima day and minute and a fresh id", () => {
  vi.spyOn(socialPublications, "now").mockReturnValue({ day: "2026-12-01", time: "09:15" });
  const first = loader(loaderArgs(url));
  expect(first).toMatchObject({ now: { day: "2026-12-01", time: "09:15" }, base: "/es-PE/social-publications" });
  expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(loader(loaderArgs(url)).id).not.toBe(first.id);
});

test("the create action redirects to the page holding the new row with notice created", async () => {
  const record = vi.spyOn(socialPublications, "record").mockResolvedValue(saved);
  vi.spyOn(socialPublications, "pageOf").mockResolvedValue({ success: true, data: 2 });
  const response = await run({ publication: body() }) as Response;
  expect(record).toHaveBeenCalledWith({ id: publicationId, ...publicationFields }, access);
  expect(response.headers.get("Location")).toBe("/es-PE/social-publications?page=2&notice=created");
});

test("the create action redirects to page 1 with notice created when locating the new row fails after the commit", async () => {
  vi.spyOn(socialPublications, "record").mockResolvedValue(saved);
  vi.spyOn(socialPublications, "pageOf").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  expect(((await run({ publication: body() })) as Response).headers.get("Location")).toBe("/es-PE/social-publications?notice=created");
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "social_publication_read_failed", operation: "page_of" }), "social_publication_read_failed");
  vi.spyOn(socialPublications, "pageOf").mockRejectedValue(new Error("boom"));
  expect(((await run({ publication: body() })) as Response).headers.get("Location")).toBe("/es-PE/social-publications?notice=created");
});

test("the create action answers invalid for a malformed publication field without calling the use case", async () => {
  const record = vi.spyOn(socialPublications, "record");
  for (const fields of [{ publication: "{not json" }, {} as Record<string, string>, { publication: body({ extra: 1 }) }, { publication: body({ id: "nope" }) }]) {
    expect(await run(fields)).toEqual({ code: "INVALID_SOCIAL_PUBLICATION" });
  }
  expect(record).not.toHaveBeenCalled();
});

test("the create action answers every known rejection as data, with the saved id on already exists", async () => {
  const record = vi.spyOn(socialPublications, "record");
  record.mockResolvedValueOnce({ success: false, error: { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", message: "x", publicationId: publicationId as never } });
  expect(await run({ publication: body() })).toEqual({ code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", publicationId });
  record.mockResolvedValueOnce({ success: false, error: { code: "INVALID_SOCIAL_PUBLICATION", message: "x", issue: "FUTURE_START", field: "startedAt" } });
  expect(await run({ publication: body() })).toEqual({ code: "INVALID_SOCIAL_PUBLICATION", issue: "FUTURE_START", field: "startedAt" });
  record.mockResolvedValueOnce({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "x" } });
  expect(await run({ publication: body() })).toEqual({ code: "PERSISTENCE_UNAVAILABLE" });
  record.mockResolvedValueOnce({ success: false, error: { code: "ID_CONFLICT", message: "x" } });
  expect(await run({ publication: body() })).toEqual({ code: "ID_CONFLICT" });
});
