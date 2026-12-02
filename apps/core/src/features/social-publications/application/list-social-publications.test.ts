import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { listSocialPublications } from "@core/src/features/social-publications/application/list-social-publications";

const readPage = (total: number) => vi.fn(async () => ok({ items: [], total }));

test("list defaults to page 1 of 20 and reports the last page", async () => {
  const read = readPage(45);
  expect(await listSocialPublications({}, { readPage: read })).toMatchObject({ success: true, data: { page: 1, pageSize: 20, total: 45, lastPage: 3 } });
  expect(read).toHaveBeenCalledWith({ offset: 0, limit: 20 });
});

test("list reads the offset of page 2", async () => {
  const read = readPage(25);
  expect(await listSocialPublications({ page: 2 }, { readPage: read })).toMatchObject({ success: true, data: { page: 2, lastPage: 2 } });
  expect(read).toHaveBeenCalledWith({ offset: 20, limit: 20 });
});

test("list rejects page 0, a negative page and a page that is not whole", async () => {
  for (const page of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
    const read = readPage(0);
    expect(await listSocialPublications({ page }, { readPage: read })).toMatchObject({ success: false, error: { code: "INVALID_PAGE" } });
    expect(read).not.toHaveBeenCalled();
  }
});

test("list reports an empty company as one page with no rows", async () => {
  expect(await listSocialPublications({}, { readPage: readPage(0) })).toMatchObject({ success: true, data: { items: [], total: 0, lastPage: 1 } });
});

test("list does not clamp a page past the last", async () => {
  expect(await listSocialPublications({ page: 9 }, { readPage: readPage(5) })).toMatchObject({ success: true, data: { page: 9, lastPage: 1 } });
});

test("list answers a persistence failure as is", async () => {
  const read = vi.fn(async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }));
  expect(await listSocialPublications({}, { readPage: read })).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});
