# App updates without another APK

A change of the app's JavaScript or assets reaches the installed Android APKs through Expo's update
service (EAS Update). The app downloads it in the background and uses it the next time it is opened;
it never restarts while a screen is in use. Settings shows the version in use.

## How a change is published

Every push to `main` that touches the app runs `.github/workflows/mobile-update.yml`. It compares the
runtime of the commit (a hash of its native part, `apps/mobile/fingerprint.config.js`) with the
repository variable `MOBILE_APK_RUNTIME`, waits until `GET /version` answers that commit, and
publishes to the `production` channel. A newer app change on `main` supersedes the run. With another
runtime, or without the variable, nothing is published: the run fails and the merged pull request
gets a comment.

The workflow needs the secret `EXPO_TOKEN` (robot user with the Developer role) and the Expo project
id in `expo.extra.eas.projectId` of `apps/mobile/app.json`. An APK built without the id never
receives updates, so build one only after the id is there.

A test app (`ANDROID_APPLICATION_ID`) uses the `test` channel, has its own runtime and accepts a
core at `http://localhost`. To build it, set `EXPO_PUBLIC_CORE_URL` in the environment, which wins
over `apps/mobile/.env.production`.

## When an update is enough

*An update is enough* for TypeScript, texts, styles, images and fonts loaded by the app. *An APK is
needed* for Kotlin, Go, a printer library, permissions, the icon or splash screen, a new or updated
package with native code, or a new Expo version. The run decides; the list only helps to foresee it.

## Installing an APK

Build from `origin/main` as usual, sign it and install it over the existing app. Then, with that same
file:

```sh
gh variable set MOBILE_APK_RUNTIME --body "$(unzip -p <apk> assets/fingerprint)"
gh workflow run mobile-update.yml
```

The second command publishes what entered `main` meanwhile. If it answers «needs a new APK», that
APK was not built from the same native part, for example with another `NODE_ENV`.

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
