import { decidePublication, matchingAnswersNeeded, publicEnvironment, readServedCommit, serverCoversCommit, waitForPublication, type IsAncestor, type PublicationFacts, type Waiting } from "./decision";

const commit = "b".repeat(40);
const older = "a".repeat(40);
const later = "c".repeat(40);
// main is older → commit → later.
const history = [older, commit, later, "origin/main"];
const isAncestor: IsAncestor = (ancestor, descendant) => history.indexOf(ancestor) <= history.indexOf(descendant);

const compatible: PublicationFacts = { newerAppChangeOnMain: false, runtime: "r1", installedApkRuntime: "r1", serverHasCommit: true };
const whenServerAnswers = (body: unknown) => decidePublication({ ...compatible, serverHasCommit: serverCoversCommit(readServedCommit(body), commit, isAncestor) });

test("publishes when the APK is compatible and the server has the commit", () => {
  expect(whenServerAnswers({ commit })).toBe("publish");
  expect(matchingAnswersNeeded).toBe(3);
});

test("asks for a new APK when the native part differs, without waiting for the server", () => {
  expect(decidePublication({ ...compatible, runtime: "r2", serverHasCommit: false })).toBe("needs_apk");
});

test("asks for a new APK when the installed one is unknown", () => {
  expect(decidePublication({ ...compatible, installedApkRuntime: null })).toBe("needs_apk");
});

test("waits while the server runs an older commit", () => {
  expect(whenServerAnswers({ commit: older })).toBe("wait_for_server");
});

test("waits when the server's answer is malformed or has no commit", () => {
  for (const body of [{ commit: null }, { commit: "main" }, {}, "ok", null]) expect(whenServerAnswers(body)).toBe("wait_for_server");
});

test("accepts a server that already runs a later commit", () => {
  expect(whenServerAnswers({ commit: later })).toBe("publish");
});

test("skips a commit when main has a newer app change", () => {
  expect(decidePublication({ ...compatible, newerAppChangeOnMain: true, runtime: "r2", serverHasCommit: false })).toBe("superseded");
});

const waiting = (overrides: Partial<Waiting>): Waiting => ({
  runtime: "r1", installedApkRuntime: "r1", refreshMain: () => {}, newerAppChangeOnMain: () => false,
  serverCoversCommit: async () => true, timedOut: () => false, pause: async () => {}, ...overrides,
});

test("keeps waiting after a failed git fetch and counts the server's answers again", async () => {
  const refreshMain = jest.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => {}).mockImplementationOnce(() => { throw new Error("no network"); });
  const server = jest.fn(async () => true);
  expect(await waitForPublication(waiting({ refreshMain, serverCoversCommit: server }))).toBe("publish");
  expect(refreshMain).toHaveBeenCalledTimes(6);
  expect(server).toHaveBeenCalledTimes(5);
});

test("gives up at the deadline when git fetch never answers", async () => {
  let looks = 0;
  const refreshMain = () => { throw new Error("no network"); };
  expect(await waitForPublication(waiting({ refreshMain, timedOut: () => ++looks === 3 }))).toBe("remote_unreachable");
});

test("gives up on the server when git answers and the commit never shows", async () => {
  let looks = 0;
  expect(await waitForPublication(waiting({ serverCoversCommit: async () => false, timedOut: () => ++looks === 3 }))).toBe("server_timeout");
});

test("every public variable of the app reaches the published update, and the token does not", () => {
  const loaded = { EXPO_PUBLIC_CORE_URL: "https://app.example", EXPO_PUBLIC_PRIVACY_POLICY_URL: "https://example/privacidad", EXPO_TOKEN: "secret", HOME: "/home" };
  expect(publicEnvironment(loaded)).toEqual({ EXPO_PUBLIC_CORE_URL: "https://app.example", EXPO_PUBLIC_PRIVACY_POLICY_URL: "https://example/privacidad", NODE_ENV: "production" });
});
