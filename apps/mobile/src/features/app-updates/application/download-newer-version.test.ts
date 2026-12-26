import { ok } from "@shared/functional";
import { downloadNewerVersion } from "./download-newer-version";

const lastCheckedAt = new Date("2026-12-25T10:00:00Z");
const minutesLater = (minutes: number) => () => new Date(lastCheckedAt.getTime() + minutes * 60_000);

test("downloads a newer version without restarting", async () => {
  const download = jest.fn(async () => ok("downloaded" as const));
  expect(await downloadNewerVersion({ lastCheckedAt }, { clock: minutesLater(15), download })).toEqual(ok("downloaded"));
  expect(download).toHaveBeenCalledTimes(1);
});

test("does not look again before 15 minutes", async () => {
  const download = jest.fn(async () => ok("none" as const));
  expect(await downloadNewerVersion({ lastCheckedAt }, { clock: minutesLater(14), download })).toEqual(ok("too_soon"));
  expect(download).not.toHaveBeenCalled();
});
