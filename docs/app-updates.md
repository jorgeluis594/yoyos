# App updates without another APK

A change of the app's JavaScript or assets reaches the installed Android APKs through Expo's update
service (EAS Update), without installing another APK. The app downloads it in the background and
uses it on a later opening; it never restarts in the middle of a sale, a payment or a chat. Updates
are Android only.

## Decisions

- **EAS Update hosts the updates, not core.** Hosting, the update protocol and rollback would
  otherwise be written and maintained here, and waiting for `GET /version` already keeps the server
  first. Its free plan covers the current number of phones.
- **The runtime is a fingerprint of the native part, never a typed value.** An update reaches only an
  APK with the same runtime, without depending on someone remembering to change a number.
- **The fingerprint adds the Go sources, the WhatsApp patches and the Go build script.** The library
  they produce is not in Git and the default fingerprint does not see the Go code.
- **It ignores the version, version code, app name, application id, Expo project id, Google services file,
  package scripts, `.gitignore` and native tests.** They differ between machines without changing
  what the JavaScript can call. The exact rule is `apps/mobile/fingerprint.config.js`.
- **The installed APK's runtime is the repository variable `MOBILE_APK_RUNTIME`, not a file.** A
  commit to `main` would redeploy production. A missing or old value publishes nothing.
- **The Expo project id is versioned in `apps/mobile/app.json`.** It is public, and an APK built
  without it would never receive an update without anybody noticing.
- **Updates are not signed with our own certificate.** Expo offers it only on an expensive plan. They
  travel over HTTPS and publishing needs the token, so whoever holds the token can send code to the
  phones.
- **A test app has its own channel.** It can never receive or publish production updates.

## When the app applies an update

The app looks for a newer version on a cold start, when its first screen mounts and when it returns
to the foreground, at most every 15 minutes after a look that answered. It never restarts to
download.

Closing the app does not always end its process: the payment reader keeps it, and Android may keep it
for a while. So an opening is either a cold start or opening the app again while the process stayed
alive.

- **The first opening of a process never restarts.** A cold start already runs the newest version
  downloaded before, and restarting there could loop on an update that crashed.
- **From the second opening of the same process, a pending update is applied**, before anything of
  the app is drawn.
- **An update that finishes downloading while the app is open waits for the next opening**, so a half
  written order is never lost. Sending the app to the background and back downloads but does not
  apply.
- **Applying restarts the whole process, not only the JavaScript** (`apps/mobile/modules/app-restart`).
  The update library watches for an update that crashes only from a process start, so after a reload a
  bad one left an empty screen on every opening. WhatsApp and the payment reader reconnect by
  themselves; a payment notice that arrives in those seconds may be missed. Each restart also widens an
  accepted limit of [WhatsApp](whatsapp.md): a buyer's device that asks for a message again after the
  app process ended gets no answer, while the seller sees it as sent.
- **Opening the app from a notice postpones the update**, because the restart would lose the tap.
- **The latest 50 opened notices are remembered on the phone**, so none opens again. The restart
  itself does not hand the tap over, but Android can recreate the activity with the notice's intent,
  for example from recent apps.
- **Preparing an update has a 5 s limit.** If the app does not become active or restart in time, or
  the restart fails, the current version is drawn, so the splash screen never stays.

Without network, or when a download fails or is cut, the app opens with the version it had and shows
no error; a later look tries again. An update that crashes while loading costs one opening stuck on
the splash screen. The library marks it as failed, the next opening runs the previous version and the
app does not download it again.

## The app version

The app is versioned as `major.minor`. The number names an APK, not the code it runs:

- **Minor goes up with every new APK delivered**: 1.1, 1.2, …, 1.10.
- **Major goes up only when the founder decides it**, and minor returns to 0.
- **An update never changes the number.** It is recognized by its date.
- **Android's version code goes up by one with every APK**, because Android rejects an APK whose code
  is lower than the installed one. Sellers do not see it.

Both are typed by hand in `apps/mobile/app.json`, their only place: `expo.version` and
`expo.android.versionCode`. Version 1.1 is version code 12. The APKs before it all say 1.0.0.

The last line of Settings shows «Versión 1.1» for the code inside the APK and «Versión 1.1 ·
actualizada el 26 dic» for an update, with the date it was published. The number is read from the
installed APK and never from `app.json`, which travels inside every update: a phone with an older APK
would otherwise show a version it does not have. The update's short id is not shown; two updates of
the same day look the same there, and `update:list` tells them apart by time.

## How a change is published

Every push to `main` that touches the app (`apps/mobile`, `shared`, `patches`,
`docs/design-tokens.json` or the workflow) runs `.github/workflows/mobile-update.yml`, which can also
be started by hand. It decides in this order:

1. A newer app change is on `main`: the run ends; that change has its own run, which contains this
   one. An old run repeated by hand therefore never publishes older code.
2. The runtime of the commit differs from `MOBILE_APK_RUNTIME`, or the variable is missing: nothing
   is published, the run fails saying a new APK is needed and the merged pull request gets a comment.
3. Otherwise it waits until `GET /version` of production core answers that commit, or a later one of
   `main`, three times in a row, and publishes to the `production` channel. Three answers are needed
   because the old and new containers overlap during a deployment.

It fails without publishing if the server does not get there in 40 minutes. Runs go one at a time and
a running one is not cancelled.

`GET /version` answers `{ "commit": "<40 hex>" | null }` without a session, from the `SOURCE_COMMIT`
that Coolify sets. It is separate from `/health`, whose text the uptime monitor validates.

`EXPO_TOKEN` reaches only the publishing step, so dependency install scripts cannot read it.

## The Expo project

Updates use the Expo project that already holds the push notice credentials. `apps/mobile/app.json`
names it: `slug` `yoyos`, `owner` `jorgeluis594s-team` and `expo.extra.eas.projectId`. The GitHub
secret `EXPO_TOKEN` is the token of a robot user with the Developer role.

To replace the project, change those three values, give a robot user of the new project the Developer
role, save its token as `EXPO_TOKEN`, and build and install an APK as below. The push notice
credentials must move to the new project too. A new `slug` changes the runtime; the owner and the id
do not. Without a project id an APK asks for no updates and nothing is published.

## When an update is enough

*An update is enough* for TypeScript, texts, styles, images and fonts loaded by the app. *An APK is
needed* for Kotlin, Go, a printer library, permissions, the icon or splash screen, a new or updated
package with native code, or a new Expo version. The run decides; the list only helps to foresee it.
It errs on the safe side: a change of a build package can ask for an APK that was not strictly
needed.

## Installing an APK

First raise `expo.version` and `expo.android.versionCode` in `apps/mobile/app.json`, as
[the app version](#the-app-version) says, and merge that change to `main`. Raise them only once per APK
delivered, not per build attempt. Neither changes the runtime, so that merge alone asks for no APK.

Build from `origin/main` as usual, but from a clean directory or with
`./gradlew :app:createReleaseUpdatesResources --rerun assembleRelease`: an incremental build keeps the
old `assets/fingerprint` when only native module sources changed, because Gradle does not see them as
inputs of that task. Sign it and install it over the existing app. Then, with that same file:

```sh
gh variable set MOBILE_APK_RUNTIME --body "$(unzip -p <apk> assets/fingerprint)"
gh workflow run mobile-update.yml
```

The second command publishes what entered `main` meanwhile. If it answers «needs a new APK», that
APK was not built from the same native part, for example with another `NODE_ENV`, or it carries the
old fingerprint of an incremental build.

Google Play receives the bundle instead: `./gradlew :app:createReleaseUpdatesResources --rerun bundleRelease`,
signed with the same key.

## What the release build checks

`assembleRelease` and `bundleRelease` check what they are about to package and, when something fails,
write no APK or bundle and delete the ones an earlier build left. Nobody runs anything else, debug
builds are not checked and no CI workflow builds the app, because the native build is too slow for pull
requests; so a permission added by an updated library is found on release day. The app asks only for
the permissions it uses. The task is
`apps/mobile/release/release-check.gradle`, added to the generated project by
`apps/mobile/plugins/with-release-check.js`; its messages start with `release check:`.

| Failure | What to do |
| --- | --- |
| `permission outside the approved list`, or another `maxSdkVersion` | A library added or changed a permission. If the app does not use it, add it to `BLOCKED_PERMISSIONS` in `apps/mobile/app.config.js`; if it does, approve it in `apps/mobile/release/android-permissions.json` with its `maxSdkVersion`, when it has one, and the reason. Either way, prebuild again |
| `backup is allowed` | Keep `android.allowBackup: false` in `app.config.js`; no saved key leaves the phone |
| `library without 16 KB pages` | Play rejects it. Build the library with `-Wl,-z,max-page-size=16384`, or update the package that ships it. `modules/whatsapp/scripts/build-go.sh` already checks its own |

An approved permission also needs its place in the Play Console declarations.

## Trying an update on a test app

Setting `ANDROID_APPLICATION_ID` builds an app that installs beside the real one. It uses the `test`
channel, has its own runtime and accepts a core at `http://localhost`. To build it, set
`EXPO_PUBLIC_CORE_URL` in the environment, which wins over `apps/mobile/.env.production`.

To publish to it, run `node scripts/publish-update/publish.ts` from `apps/mobile` with the same two
variables, `EXPO_TOKEN`, and the test APK's runtime in `MOBILE_APK_RUNTIME`. Without
`ANDROID_APPLICATION_ID` that script publishes to `production`.

## Rolling back

These commands need an Expo session or `EXPO_TOKEN`. From `apps/mobile`, find the id of the bad
update, which is the latest one, and roll it back:

```sh
pnpm dlx eas-cli@28.5.0 update:list --branch production
pnpm dlx eas-cli@28.5.0 update:rollback <bad group> --platform android
```

The command republishes the update before it for the same runtime. If the bad one is the first of its
runtime, as happens after an APK with another native part, there is no earlier update that phones
would accept, and the command orders them to return to the version inside the APK. To go back further
than one update: `update:republish --group <good group> --platform android`, without `--channel`,
which the CLI rejects next to `--group`.

Phones apply it on an opening, like any update. Then revert the change on `main`, or the next merge
publishes it again. Roll the update back before rolling core back: it may need the newer server.

If the bad update raised the `user_version` of the local WhatsApp database, do not go back, neither
to an earlier update nor to the version inside the APK: the older code refuses to open it and
WhatsApp stops working in the app until a newer version arrives. In that case publish a fix.
