# App updates without another APK: product definition

**Status:** definition ready to implement. 2026-12-25. Written from the founder's task (Todoist 6hqc3P57jp243xF3), which already sets the behavior; no product review gate. Technical design: [actualizar-la-app-sin-instalar-otro-apk-technical.md](actualizar-la-app-sin-instalar-otro-apk-technical.md).

## Goal

A change to the app that does not touch its native part reaches the Android phones that already have it installed, by itself, without installing another APK.

## Behavior

- When it opens, the app looks for a new version, downloads it in the background and uses it on the next start. It never restarts by itself in the middle of a sale, a payment or a chat.
- Without internet, or when the download fails, the app opens as usual with the version it already had.
- An update never reaches an APK with a different native part (WhatsApp, notification reader, Brother printer, permissions, Expo version). This is detected automatically; it does not depend on someone remembering to change a number.
- When a change of the app enters `main` it is published by itself. If it needs a new APK it is not published, and that is said visibly.
- A bad update can be rolled back to the previous version.
- The app shows which version it is using, enough to tell two updates of the same APK apart.

## Constraints

- There is no staging: production only, and a merge to `main` deploys. Publication cannot get ahead of a server change the app needs.
- Today a test of the WhatsApp module (`IT-BLD-07` in `apps/mobile/modules/whatsapp/build.contract.test.ts`) forbids over-the-air updates, so that a native change always ships with a new APK. That guarantee stays: the test is replaced by one of the compatibility rule, not just deleted.
- Android only for now.
- Nobody unlinks, uninstalls or clears the data of the app on the founder's phone. Credentials never go to the repository.

## Out of scope

Publishing on Play Store and the «minimum version» notice.

## Acceptance criteria

1. A published text change reaches an installed APK without reinstalling it.
2. An APK with another native part does not receive the update.
3. When an update is enough and when an APK is needed is documented.
4. With no connection or a failed download the app opens with the version it had.
5. A downloaded update is applied only on the next start.
6. A merge to `main` that changes only the app's JavaScript or assets is published once the server of that commit is live; one that needs a new APK is not published and is reported visibly.
7. A published update can be rolled back with a documented procedure.
8. The version in use is visible in the app.
