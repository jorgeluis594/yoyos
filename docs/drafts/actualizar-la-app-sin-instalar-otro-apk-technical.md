# App updates without another APK: technical design

**Status:** design closed, pending implementation; the founder still has to confirm the answer in section 17. 2026-12-25. Based on [actualizar-la-app-sin-instalar-otro-apk.md](actualizar-la-app-sin-instalar-otro-apk.md). Base: `actualizar-la-app-sin-instalar-otro-apk` at `6b15fb23b`.

## 1. Technical goal

The APK carries `expo-updates` and a runtime version: a hash of its native part. Every push to `main` that touches the app computes the same hash in GitHub Actions. If it equals the hash of the installed APK, the job waits until core serves that commit and publishes the JavaScript and assets to Expo's update service (EAS Update). If it differs, nothing is published and the job says a new APK is needed. The phone downloads in the background and applies the update the next time the app is opened.

```text
push to main ─┬─▶ Coolify deploys web ──▶ GET /version = commit
              └─▶ Actions: runtime of the commit = runtime of the installed APK?
                     no ──▶ red run + PR comment «needs a new APK»
                     yes ─▶ wait for GET /version ──▶ eas update (channel production)
                                                          │
phone: open app ──▶ check and download in background ◀────┘ ──▶ next opening runs it
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Delivery service | EAS Update, on the Free plan. Comparison below; decided by the review gate (section 17). |
| Platform | Android only: the publication uses `--platform android` and nothing is built or published for iOS. |
| Compatibility rule | `runtimeVersion: { policy: "fingerprint" }` with a versioned `apps/mobile/fingerprint.config.js`. The hash is computed from versioned sources and the lockfile, never typed by hand. |
| Go library | The generated `WhatsAppGo.aar` is ignored; its inputs (`modules/whatsapp/go`, `patches`, `scripts/build-go.sh`) are added as sources. Reason: CI does not have the AAR, and the default fingerprint does not see the Go code at all. |
| What does not count as native | `versionCode`, app name, application id, Expo project id, `google-services.json`, package scripts, `.gitignore`, native test sources. They differ between machines without changing what the JavaScript can call. |
| When it is applied | On the next opening. An opening is a cold start, or the app being opened after it was closed while its process stayed alive (section 10). It never reloads while a screen is in use. |
| When it looks | On cold start (library default, `ON_LOAD`, `fallbackToCacheTimeout: 0`) and when the app comes to the foreground, at most every 15 minutes (initial value, adjustable). |
| Which APK is installed | GitHub repository variable `MOBILE_APK_RUNTIME`, set when the founder installs an APK. Not a file in Git: a commit to `main` would redeploy production. If it is missing or old, the job reports «needs a new APK» and publishes nothing, so forgetting it is safe. |
| Server first | The job publishes only after `GET /version` on `https://app.yoyos.lat` answers the commit, or a later one of `main`, three times in a row 10 s apart. |
| Order of merges | One job at a time (`concurrency`, without cancelling the running one). A commit is skipped when `main` already has a newer change to the app: that one has its own run and contains this one. |
| «Needs a new APK» is said | The run ends in red with that title, which GitHub emails, and the merged pull request gets a comment. |
| Rollback | `eas update:rollback` of the bad update, then a revert on `main`. It returns to the previous update of that runtime or, if there is none, to the version inside the APK. Procedure in section 15. |
| Version shown | One line at the end of Configuración: «Versión 11» for the APK as installed and «Versión 11 · a1b2c3d4 · 25 dic, 14:32» with an update (`versionCode`, first 8 characters of the update id, its date). |
| Test app | `ANDROID_APPLICATION_ID` (already supported) also selects the update channel `test`, so a test app can never receive or send production updates. The channel is part of the runtime, so the test app and the real APK have different runtimes. |
| Expo project id | Versioned in `app.json` (`extra.eas.projectId`), not an environment variable. It is public. Reason: an APK built without it would never receive an update, and nobody would notice. |
| Code signing | Not used: Expo offers it from the 199 USD/month plan. Updates travel over HTTPS and publishing needs the token. |
| Contracts, database, permissions | No change. `GET /version` is public and returns only the commit of a public repository. |

### Delivery: comparison

| | EAS Update (chosen) | Self-hosted `expo-updates` protocol in core |
| --- | --- | --- |
| Cost | 0 USD up to 1,000 phones that download at least one update per month and 100 GiB; then 19 USD/month (3,000 phones) | 0 USD of service; R2 storage and server traffic |
| Code to own | A publish script and a workflow | Also the protocol: manifest endpoint with multipart responses and directives, asset upload and hashes, a table of published updates, rollback (estimated at three to four times the code) |
| Credentials | `EXPO_TOKEN` in GitHub. Whoever has it can send JavaScript to the phones | A publish key of our own with the same power, plus the R2 keys core already has |
| Rollback | `eas update:rollback`, included in the CLI | Our own command and its tests |
| Not ahead of the server | The job waits for `GET /version` | Strongest if the update travels inside the core image: it appears with its server. It makes the image install the mobile dependencies and run Metro on every deploy |
| If the service is down | Phones keep the version they have; publication fails in red | Same, tied to core |

EAS Update wins because the hosted protocol, storage and rollback are what would otherwise be written and maintained, and waiting for `GET /version` gives the same guarantee. Expo is already a dependency for push notices. The library speaks an open protocol, so moving later means a new `updates.url` and one APK.

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| App configuration | `apps/mobile/app.json`, `app.config.js` | No `updates` or `runtimeVersion`. `EAS_PROJECT_ID`, `GOOGLE_SERVICES_JSON` and `ANDROID_APPLICATION_ID` come from the environment. `NODE_ENV=development` enables cleartext HTTP |
| Ban on updates | `apps/mobile/modules/whatsapp/build.contract.test.ts` (`IT-BLD-07`) | Fails if `expo-updates` is a dependency or appears in the configuration |
| Unused dependency note | `apps/mobile/knip.ts` | Ignores `expo-updates` |
| Go library | `modules/whatsapp/scripts/build-go.sh` | Pins Go, whatsmeow and gomobile; the AAR is ignored by Git. The Brother AAR is versioned |
| Services that keep the process alive | `WhatsAppService` (foreground, `stopWithTask="false"`, `START_STICKY`), `NotificationReaderService` (bound by the system) | With WhatsApp linked or the payment reader on, closing the app does not end its process or its JavaScript |
| Headless JavaScript | `apps/mobile/index.ts` | A captured payment starts JavaScript with no screen |
| Server address | `src/shared/infrastructure/core-url.ts` | A release build throws at startup without an HTTPS address |
| Push token | `notifications/infrastructure/expo-notifications-gateway.ts` | Reads the project id from `Constants.expoConfig`, which an update replaces with its own configuration |
| Local database | `whatsapp/infrastructure/local-database.ts` | Migrates forward by `user_version` and refuses to open a version it does not know |
| Settings screen | `src/app/(tabs)/settings/index.tsx` | List of `ListRow`; shows no version |
| Core health | `apps/core/src/app.ts` `GET /health` | Answers `ok`; does not say which commit runs |
| Deployment | `apps/core/Dockerfile`, Coolify | Rolling update: the new container migrates, passes its healthcheck, then replaces the old one. `yoyos-web` receives `SOURCE_COMMIT` with the full 40-character commit (confirmed in production) |
| CI | `.github/workflows/ci.yml` | Pull requests only. Nothing runs on push to `main` |

**Measured on this repository** with `expo-updates` 57.0.29 and `@expo/fingerprint` 0.20.13, in throwaway copies:

| Case | Runtime |
| --- | --- |
| Clean checkout; another path with a generated AAR, module build output and `google-services.json`; `versionCode` 11; other Expo project id | Equal |
| Edit of app TypeScript, a module's TypeScript, a Go test, the package scripts | Equal |
| Edit of Kotlin, Go, `go.mod`, a whatsmeow patch, the Brother AAR, a module manifest, a permission; new version of an Expo package | Different |
| `NODE_ENV=development` instead of `production` | Different (cleartext HTTP is native) |
| Channel `test` instead of `production` | Different (measured in the design review) |

Not covered by that measurement: the hash Gradle writes in a real APK. By its source the build task calls the same function, and the final verification compares both.

## 4. Gaps this design closes

1. The app has no way to receive JavaScript (sections 10 and 12).
2. The default fingerprint misses the Go sources and changes with `versionCode` and `google-services.json` (section 6).
3. With WhatsApp linked or the payment reader on, the library alone would neither look for nor apply updates, because it does both once per process (section 10).
4. Nobody can ask production which commit it runs (section 5).
5. Nothing publishes on merge or decides whether an update is enough (section 5).
6. The version in use is not visible (section 10).

## 5. Use cases

### `applyDownloadedUpdate` (mobile, `app-updates`, new)

```ts
export type AppUpdateError = Readonly<{ code: "UPDATE_UNAVAILABLE"; message: string }>;
export type ApplyDownloadedUpdateDependencies = Readonly<{
  hasDownloadedUpdate: () => boolean;
  restart: () => Promise<Result<null, AppUpdateError>>;
}>;
export function applyDownloadedUpdate(deps: ApplyDownloadedUpdateDependencies): Promise<Result<"restarting" | "current", AppUpdateError>>;
```

1. Without a downloaded update, return `current`.
2. Restart the JavaScript with it and return `restarting`. On failure the app continues with the version it had.

### `downloadNewerVersion` (mobile, `app-updates`, new)

```ts
export type DownloadNewerVersionInput = Readonly<{ lastCheckedAt: Date }>;
export type DownloadNewerVersionDependencies = Readonly<{
  clock: () => Date;
  download: () => Promise<Result<"downloaded" | "none", AppUpdateError>>;
}>;
export function downloadNewerVersion(input: DownloadNewerVersionInput, deps: DownloadNewerVersionDependencies): Promise<Result<"downloaded" | "none" | "too_soon", AppUpdateError>>;
```

1. Less than 15 minutes since `lastCheckedAt`: return `too_soon`.
2. Check and download. It never restarts. A failure is not shown to the seller; the next foreground tries again.

`download` answers `downloaded` in two cases: a newer update, or an order to return to the version inside the APK. `expo-updates` reports the second with `isRollBackToEmbedded: true` and `isAvailable: false` in the check, and `isNew: false` in the fetch. The adapter therefore looks at both fields of the check and calls the fetch only when one of them is set: the fetch records the return and leaves it pending for the next opening. With neither set it answers `none` without fetching. The check rejects an update that already crashed on this phone and the fetch does not, so fetching always would mark it as pending again and restart the app for nothing.

### `decidePublication` (publish script, new, pure)

```ts
export type PublicationFacts = Readonly<{
  newerAppChangeOnMain: boolean;
  runtime: string;
  installedApkRuntime: string | null;
  serverHasCommit: boolean;
}>;
export type Publication = "superseded" | "needs_apk" | "wait_for_server" | "publish";
export function decidePublication(facts: PublicationFacts): Publication;
```

Evaluated in that order. The script reevaluates every 10 s while the answer is `wait_for_server`, for up to 40 minutes (initial value, adjustable), and then fails. `serverHasCommit` means the commit is the one in `GET /version` or its ancestor, seen three times in a row. The answer is validated with Zod, and an unknown or malformed one counts as «no».

Both Git facts need the full history of `main`: the checkout uses `fetch-depth: 0`, and the script runs `git fetch origin main` before each evaluation.

### `GET /version` (core, new route)

Answers `{ "commit": "<40 hex>" | null }` with `Cache-Control: no-store`, from `SOURCE_COMMIT`. Any other value is `null`. It sits next to `/health`, before request logging and without a session. `/health` does not change: the uptime monitor validates its text.

## 6. Domain and typing

| Type | Why it exists |
| --- | --- |
| `AppVersion = { kind: "installed"; build: string } \| { kind: "updated"; build: string; updateId: string; publishedAt: Date }` | Tells the APK's own version from an update without null pairs |
| `AppUpdateError` | Stable code for a service that does not answer |
| `Publication` | The four outcomes of a merge |

`apps/mobile/fingerprint.config.js` is the compatibility rule:

| Option | Value |
| --- | --- |
| `extraSources` | `modules/whatsapp/go`, `modules/whatsapp/patches`, `modules/whatsapp/scripts/build-go.sh` |
| `ignorePaths` | `modules/whatsapp/android/libs/**/*`, `modules/*/android/src/{test,androidTest}/**/*`, `modules/whatsapp/go/**/*_test.go`, `google-services*.json` (in the app folder and in any other) |
| `sourceSkips` | `ExpoConfigVersions`, `ExpoConfigNames`, `ExpoConfigAndroidPackage`, `ExpoConfigEASProject`, `PackageJsonScriptsAll`, `GitIgnore` |

With pnpm the tool does not hash the contents of the packages in `node_modules`; it hashes their resolved name and version. That is enough because the lockfile fixes the contents of each version, and patches live in `apps/mobile/patches`, which is a source.

## 10. Mobile

A seller who closes and opens the app expects the new version. With a service alive, the process and its JavaScript survive and only the root component mounts again. So the root mount is the moment of opening:

1. The root component mounts. The first mount of a JavaScript runtime never restarts: a cold start already runs the newest version downloaded before, so whatever is pending at that point was downloaded during this same opening, or is an update that crashed and that the library's startup check marks again. From the second mount of the same runtime on (process kept alive), if an update is already downloaded, nothing is drawn, the app waits until it is `active` and `applyDownloadedUpdate` restarts the JavaScript. This is decided once per mount: an update that finishes downloading later waits for the next opening. An opening from a notice the app has not handled yet does not restart: the restart would lose the tap. It is asked just before restarting, once the app is `active`, and only an unhandled tap counts, since the library keeps the last one while the process lives. The notices feature exposes it and the root layout passes it, so `app-updates` does not import `notifications`.
2. Otherwise the app draws as today.
3. On each return to the foreground, `downloadNewerVersion` runs.

Restarting the JavaScript does not stop the WhatsApp connection, which lives in the native service (`runtimeDestroyed` only detaches the listener). Received messages stay in the native inbox and captured payments in the native queue until JavaScript confirms them, as when the app is closed. Waiting for `active` matters: the library resumes the previous, already destroyed activity if none is resumed.

| Situation | Result |
| --- | --- |
| No network on opening | Opens with the version it had; no wait and no notice |
| Download cut halfway | The update is not used; the next check resumes with the missing files |
| Update downloaded during a sale, payment or chat | Nothing changes until the app is closed and opened |
| App only sent to the background and brought back | Downloads, does not apply |
| Update that crashes before drawing | The library marks it as failed and returns to the previous one, which draws; later openings do not restart |
| Update applied after the app was opened from a notice | The notice already opened does not open again: the id of the last handled notice is kept on the phone, because the library hands it over again after a restart |
| Return to the version inside the APK, found on coming to the foreground | Applied on the next opening, like an update |
| The same return, found by the check of a cold start | Applied on the next cold start. The library does not mark it as pending there, so a process kept alive needs the next foreground check, at least 15 minutes later, and then an opening |
| App opened by tapping a notice, with an update downloaded | The current version is drawn and the notice opens its order or chat; the update is applied on a later opening |
| Restart fails | The current version is drawn |
| Expo web and debug builds | `expo-updates` is disabled; nothing runs and the version line shows only the build number, or nothing without one |

| File (`apps/mobile`) | Change |
| --- | --- |
| `package.json`, `pnpm-lock.yaml` | Add `expo-updates` `~57.0.29` and `expo-application` (already installed through another package) |
| `app.json`, `app.config.js` | Runtime policy, `updates.url` from the project id, channel header `production` or `test`, project id versioned. The test app also allows cleartext HTTP |
| `fingerprint.config.js` | New: section 6 |
| `.env.production`, `.env.example` | New versioned file with the public `EXPO_PUBLIC_CORE_URL`, read by the APK build and by the publication; `EAS_PROJECT_ID` leaves the example |
| `src/shared/infrastructure/core-url.ts` | A release build also accepts `http://localhost`, so the test app can use a local core. The real APK still blocks cleartext in Android |
| `src/features/app-updates/domain/app-version.ts` | `AppVersion` |
| `src/features/app-updates/application/{apply-downloaded-update,download-newer-version}.ts` | Use cases |
| `src/features/app-updates/infrastructure/updates-gateway.ts` | The only import of `expo-updates` and `expo-application`; translates errors |
| `src/features/app-updates/presentation/{update-on-open,app-version-line}.tsx`, `translations.ts` | Root wrapper, settings line, texts in `es` and `pt-BR` |
| `src/features/app-updates/composition.ts` | Wiring |
| `src/app/_layout.tsx`, `src/app/(tabs)/settings/index.tsx`, `src/i18n.ts` | Use the wrapper, the line and the texts |
| `modules/whatsapp/build.contract.test.ts`, `knip.ts` | Replace the `IT-BLD-07` ban; stop ignoring `expo-updates` |

## 11. Concurrency

| Failure window | What happens | Effect |
| --- | --- | --- |
| Two merges in a row, both with app changes | The first run sees the newer change and ends as `superseded` | Phones get one update with both |
| Second merge touches only core | It starts no app run; the first accepts a server that is already on the later commit | Published once |
| Second merge needs an APK and the first did not | The first may be superseded and not published on its own | Its change arrives with the new APK, already announced |
| Old run repeated by hand | `superseded` | Never publishes older code over newer |
| Deployment fails in Coolify | `GET /version` never matches; the run fails after 40 minutes | Phones keep their version |
| Old and new containers answer during the switch | Three matches in a row are required | Not ahead of the server |
| Core rolled back by hand | A published update may need the newer server | The procedure rolls back the update first |

`yoyos-worker` deploys apart and may finish a little later. The app never calls it.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/src/shared/presentation/version-route.ts`, `apps/core/src/app.ts` | New route and its registration |
| `apps/mobile/scripts/publish-update/{decision,publish}.ts` | Pure decision, and the script that reads Git, `GET /version` and the runtime, and runs `eas-cli` at a pinned version (`28.5.0`). Run by Node 24 without a build |
| `.github/workflows/mobile-update.yml` | On push to `main` for `apps/mobile/**`, `shared/**`, `patches/**`, `docs/design-tokens.json` and itself; also by hand. Permissions: `contents: read`, `pull-requests: write`. `EXPO_TOKEN` is given only to the step that runs the publish script, never to the job, so dependency install scripts cannot read it |
| `docs/app-updates.md` | New permanent document: what an update can carry and what needs an APK, installing an APK, rollback |

The publication command is `eas update --platform android --channel <channel> --environment production --message "<short sha> <subject>" --json --non-interactive`, with `NODE_ENV=production` and `.env.production` loaded by the script, because the CLI disables Expo's own `.env` loading. No variables are stored on Expo. After publishing, the script validates the CLI's JSON answer with Zod and fails if its runtime is not the one it computed.

## 13. Observability

| Event | Where | Content |
| --- | --- | --- |
| Outcome of each merge | Title and summary of the workflow run | Outcome, commit, runtime, installed runtime, update group id |
| Needs a new APK | Red run and pull request comment | «Este cambio de la app necesita un APK nuevo: no se publicó como actualización.» and a link to the procedure |
| Downloads and failures by update | Expo dashboard | Provided by the service |

Core gets no new log event: `GET /version` is polled like `/health`. The app has no logging strategy and gets none. `EXPO_TOKEN` is never printed.

## 14. Tests

**Mobile, unit (Jest)**
- `test("restarts with the downloaded update when the app is opened")`
- `test("opens the current version when there is no downloaded update")`
- `test("opens the current version when the restart fails")`
- `test("downloads a newer version without restarting")`
- `test("does not look again before 15 minutes")`
- `test("reports the update service as unavailable without network")`
- `test("downloads the return to the version inside the APK although no update is available")`
- `test("a release build accepts a local core over HTTP and rejects any other HTTP address")`

**Mobile, presentation**
- `test("does not restart when an update finishes downloading while the app is open")`
- `test("waits until the app is active before restarting")`
- `test("draws nothing of the app before restarting with a downloaded update")`
- `test("shows only the build number for the version that came in the APK")`
- `test("shows different texts for two updates of the same APK")`

**Mobile, compatibility rule (replaces the ban of `IT-BLD-07`)**
- `test("the runtime version comes from the native fingerprint, never from a typed value")`
- `test("the runtime covers the Go sources, the WhatsApp patches and the Go build script")`
- `test("the runtime covers every local native module and the resolved version of every native package")`
- `test("the runtime changes with a permission or a native module setting")`
- `test("the runtime ignores the version code, the Google services file, the project id and the generated Go library")`
- `test("a test application uses its own update channel")`
- The existing test of the Go build record stays.

**Mobile, publication script**
- `test("publishes when the APK is compatible and the server has the commit")`
- `test("asks for a new APK when the native part differs, without waiting for the server")`
- `test("asks for a new APK when the installed one is unknown")`
- `test("waits while the server runs an older commit")`
- `test("waits when the server's answer is malformed or has no commit")`
- `test("accepts a server that already runs a later commit")`
- `test("skips a commit when main has a newer app change")`

**Core, integration**
- `test("answers the deployed commit without a session")`
- `test("answers a null commit when the deployment does not say it")`

## 15. Limits and checks during implementation

**Procedures that `docs/app-updates.md` documents**

*An update is enough* for TypeScript, texts, styles, images and fonts loaded by the app. *An APK is needed* for Kotlin, Go, a printer library, permissions, the icon or splash screen, a new or updated package with native code, or a new Expo version. The run decides; the list only helps to foresee it.

*Installing an APK.* Build from `origin/main` as today, sign it and install it over the existing app. Then, with that same file:

```sh
gh variable set MOBILE_APK_RUNTIME --body "$(unzip -p <apk> assets/fingerprint)"
gh workflow run mobile-update.yml
```

The second command publishes what entered `main` meanwhile. If it answers «needs a new APK», that APK was not built from the same native part, for example with another `NODE_ENV`.

*Rolling back.* From `apps/mobile`, find the id of the bad update, which is the latest one, and roll it back:

```sh
pnpm dlx eas-cli@28.5.0 update:list --branch production
pnpm dlx eas-cli@28.5.0 update:rollback <bad group> --platform android
```

The command republishes the update before it for the same runtime. If the bad one is the first of its runtime, as happens after an APK with another native part, there is no earlier update that phones would accept, and the command orders them to return to the version inside the APK. To go back further than one update: `update:republish --group <good group> --platform android`, without `--channel`, which the CLI rejects next to `--group`.

Phones apply it on an opening, like any update. Then revert the change on `main`, or the next merge publishes it again.

If the bad update raised the `user_version` of the local WhatsApp database, do not go back, neither to an earlier update nor to the version inside the APK: the older code refuses to open it and WhatsApp stops working in the app until a newer version arrives. In that case publish a fix.

**Before the merge**
- Confirm that no deployment filter in Coolify skips commits that change only `apps/mobile`. If one exists, `GET /version` would never match.

**How each criterion is proven before the merge.** Android emulator (AVD `pixel35`), a release build with a test application id, the `test` channel and a local core at `http://localhost`. Never the founder's phone, the `production` channel or production.

| Criterion | Proof |
| --- | --- |
| 1. A text change arrives | Publish it to `test`; open, close and open: the new text shows and the APK was not reinstalled |
| 2. Another native part does not receive it | Publish to `test` from a copy with a Kotlin change: the app stays on its version. The runtime in `assets/fingerprint` equals the one computed in a clean checkout with the same `ANDROID_APPLICATION_ID` |
| 3. Documented | `docs/app-updates.md` |
| 4. No connection or failed download | Open in airplane mode, and cut the network during a download: it opens with the version it had |
| 5. Only on the next start | With an update downloaded and an order half written, nothing changes; after closing and opening, it applies. Repeated with notification access granted, which keeps the process alive |
| 6. Published after the server, or reported | Run the publish script against the local core with an older commit, the right commit and a native change: it waits, publishes to `test`, and asks for an APK |
| 7. Rollback | On `test`, with the documented command: with two updates published, the text of the first returns; with only one, the text of the APK returns and Configuración shows only the APK number. The second case is repeated with notification access granted, bringing the app to the foreground after 15 minutes and then closing and opening it |
| 8. Version visible | Screenshots of Configuración with two different updates |

Only provable after the merge: the trigger on `main` and the secret inside GitHub. The first run must say «needs a new APK», because no installed APK can receive updates yet.

**Steps only the founder can do**

| When | Step |
| --- | --- |
| Before the emulator checks | Choose the Expo project and give its id. An account already exists; it is not known whether a project does. If push notices already use one, it must be that one. Its slug must be `mobile`, the one in `app.json`, or the CLI refuses to work |
| Before the emulator checks | Create a robot user with the Developer role and save its token as the GitHub secret `EXPO_TOKEN`, and on this machine for the checks |
| After the merge | Build, sign and install the first APK with `expo-updates`, over the current app and without uninstalling it |
| After the merge | Run the two commands of «Installing an APK» |

**Left out**
- Changing Babel, TypeScript or another build package can ask for an APK that was not strictly needed, because pnpm includes them in the resolved name. It errs on the safe side.
- The notice does not say which native file changed.
- Warning on the pull request, before the merge, that an APK will be needed.
- Gradual rollout and iOS.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1 ──▶ final verification (emulator)
```

1 task. It cannot be fewer, and it is not split: the publication needs the app's runtime rule to be tested, so a second task would wait for the first instead of running in parallel. The whole is estimated at some 900 lines with tests and documentation, under the 1,500 limit. The code does not need the founder's steps; the emulator checks do.

### T1. The app receives, applies and shows updates that `main` publishes

**Scope:** the configuration and compatibility rule, the `app-updates` feature, the settings line, `GET /version`, the publish script, the workflow, the replacement of the `IT-BLD-07` ban and `docs/app-updates.md`.

**Out of scope:** Play Store, minimum version notice, iOS, gradual rollout, code signing, changes to the APK build, publishing to the `production` channel, and creating accounts or secrets.

**Acceptance criteria:**
1. With an update already downloaded, opening the app restarts it once, before any screen is drawn, and shows the new version.
2. With an order half written, an update that finishes downloading changes nothing on screen.
3. With the process kept alive by a native service, closing and opening the app applies the downloaded update.
4. Without network the app opens with the version it had and shows no error.
5. A clean checkout and one with the generated Go library, `google-services.json` and `versionCode` 11 give the same runtime. A change in a `.go` or `.kt` file gives another.
6. With the server on an older commit the script waits. With the server on the commit or a later one, it publishes. With another runtime or no `MOBILE_APK_RUNTIME`, it does not publish and ends in failure with the «needs a new APK» text.
7. `GET /version` answers the commit of `SOURCE_COMMIT` without a session, and `/health` still answers `ok`.
8. Configuración shows «Versión 11» on the APK as installed and a different text for each update, in Spanish and Portuguese.
9. An order to return to the version inside the APK, received by a running app, is applied on the next opening, and Configuración then shows only the APK number.
10. `docs/app-updates.md` has the three procedures of section 15, with the commands as written there.

**Tests:** all the titles in section 14.

**Files:** modifies and creates those in the tables of sections 10 and 12. Patterns to follow: `src/features/store-appearance/composition.ts` for the feature, `src/features/notifications/presentation/pending-unregister-flush.tsx` for the foreground listener, `GET /health` in `apps/core/src/app.ts` for the route, `.github/workflows/todoist-done.yml` for the workflow.

**Review:** own — external integration that sends code to every phone, a publication secret, and merge concurrency.

**Depends on:** nothing.

### Final verification

The table of criteria in section 15, on the emulator, after the founder's first two steps. The results and screenshots go in the pull request description.

## 17. Questions decided by the review gate

1. Who hosts the updates? **Expo (EAS Update).** Decided by the design reviewer; the founder confirms it in the final pull request.
   - Reason: free at the current scale (Expo's pricing page gives 1,000 phones a month), rollback included and far less code to own. `GET /version` already guarantees that the server goes first. The accepted risk is that whoever holds the token can send code to the phones; the robot user has the Developer role and only the publish step receives the token.
   - Discarded: our own server. It needs no external service, but the update protocol, its storage and its rollback would have to be written and maintained, and core's deployment would get slower or gain a publishing endpoint.

**Decided unless objected**

- «Next start» includes closing and opening the app while WhatsApp or the payment reader stay connected behind it. Without this, a phone with WhatsApp linked would almost never update.
- Sending the app to the background and bringing it back downloads the update but does not apply it.
- «Needs a new APK» is said with a red run, which GitHub emails, and a comment on the merged pull request.
- The version is one line at the end of Configuración, with the APK number and, if there is an update, its short id and date.
- After installing an APK, the founder runs two commands to register it. Until then nothing is published, and it is said.
- Updates are not signed with our own certificate: Expo charges 199 USD/month for it.
- The Expo project id is versioned in the public repository; it is not a secret.
- A rollback, also to the version inside the APK, is not possible across a change of the local WhatsApp database; a fix is published instead.
