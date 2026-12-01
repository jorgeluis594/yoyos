import { afterEach, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { loader } from "@core/app/routes/social-publication-list";
import { access, loaderArgs, summary } from "@core/app/routes/social-publication-test-support";

afterEach(() => vi.restoreAllMocks());

const page = (number: number, total: number, items = [summary()]) => ({ success: true as const, data: { items, page: number, pageSize: 20, total, lastPage: Math.max(1, Math.ceil(total / 20)) } });
const redirectOf = async (run: () => Promise<unknown>) => { try { await run(); } catch (thrown) { return thrown as Response; } throw new Error("The loader did not redirect."); };

test("the list loader redirects a page beyond the last to the last page", async () => {
  vi.spyOn(socialPublications, "list").mockResolvedValue(page(9, 25, []));
  const response = await redirectOf(() => loader(loaderArgs("http://localhost/es-PE/social-publications?page=9")));
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("/es-PE/social-publications?page=2");
});

test("the list loader redirects a page beyond the last of a one-page list to the list without page", async () => {
  vi.spyOn(socialPublications, "list").mockResolvedValue(page(3, 5, []));
  expect((await redirectOf(() => loader(loaderArgs("http://localhost/pt-BR/social-publications?page=3&notice=saved")))).headers.get("Location")).toBe("/pt-BR/social-publications?notice=saved");
});

test("the list loader redirects page=abc and page=0 to the list without page", async () => {
  const list = vi.spyOn(socialPublications, "list");
  for (const bad of ["abc", "0", "-1", "1.5", "99999999999999999999"]) {
    expect((await redirectOf(() => loader(loaderArgs(`http://localhost/es-PE/social-publications?page=${bad}`)))).headers.get("Location")).toBe("/es-PE/social-publications");
  }
  expect(list).not.toHaveBeenCalled();
});

test("the list loader projects the rows with Lima's day and minute and the current day", async () => {
  const list = vi.spyOn(socialPublications, "list").mockResolvedValue(page(2, 25, [summary({ shownProducts: { count: 3, firstNames: ["Casaca Denver", "Polo básico"] } })]));
  vi.spyOn(socialPublications, "now").mockReturnValue({ day: "2026-12-01", time: "09:15" });
  const result = await loader(loaderArgs("http://localhost/es-PE/social-publications?page=2&notice=created"));
  expect(list).toHaveBeenCalledWith({ page: 2 }, access);
  expect(result).toMatchObject({ base: "/es-PE/social-publications", notice: "created", list: { page: 2, pageSize: 20, total: 25, today: "2026-12-01" } });
  expect(result.list.items[0]).toMatchObject({ channel: "tiktok", contentType: "live", startedOn: "2026-11-30", startedTime: "20:00", durationMinutes: 120, shownProducts: { count: 3 } });
});

test("the list loader ignores an unknown notice", async () => {
  vi.spyOn(socialPublications, "list").mockResolvedValue(page(1, 1));
  expect((await loader(loaderArgs("http://localhost/es-PE/social-publications?notice=hacked"))).notice).toBeNull();
});

test("the list loader logs a persistence failure and answers 503", async () => {
  vi.spyOn(socialPublications, "list").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down", cause: new Error("db") } });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  await expect(loader(loaderArgs("http://localhost/es-PE/social-publications"))).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "social_publication_read_failed", companyId: access.companyId, operation: "list", errorCode: "PERSISTENCE_UNAVAILABLE" }), "social_publication_read_failed");
});

test("the list loader does not log again a stored-data failure the parser already logged", async () => {
  vi.spyOn(socialPublications, "list").mockResolvedValue({ success: false, error: { code: "INVALID_STORED_DATA", message: "bad", publicationId: "p" as never } });
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  await expect(loader(loaderArgs("http://localhost/es-PE/social-publications"))).rejects.toMatchObject({ status: 503 });
  expect(error).not.toHaveBeenCalled();
});

test("the list loader logs a thrown error and answers 503", async () => {
  vi.spyOn(socialPublications, "list").mockRejectedValue(new Error("boom"));
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  await expect(loader(loaderArgs("http://localhost/es-PE/social-publications"))).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "social_publication_read_failed", operation: "list", errorCode: "UNEXPECTED" }), "social_publication_read_failed");
});
