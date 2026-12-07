/**
 * Static source checks of the Android module: they read the Kotlin and manifest sources and do not run
 * Gradle. Behaviour of the pure policy is covered by the JVM tests under android/src/test.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "android", "src");
const kotlin = (name: string) =>
  readFileSync(join(root, "main", "java", "expo", "modules", "notificationreader", name), "utf8");
const manifest = readFileSync(join(root, "main", "AndroidManifest.xml"), "utf8");
const services = manifest.match(/<service[\s\S]*?<\/service>|<service[^>]*\/>/g) ?? [];

describe("notification-reader manifest", () => {
  test("declares the listener service with the bind permission and the headless task service", () => {
    expect(services).toHaveLength(2);
    const listener = services.find((tag) => tag.includes("NotificationReaderService")) ?? "";
    expect(listener).toContain('android:name="expo.modules.notificationreader.NotificationReaderService"');
    expect(listener).toContain('android:exported="true"');
    expect(listener).toContain('android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"');
    expect(listener).toContain('<action android:name="android.service.notification.NotificationListenerService" />');
    const task = services.find((tag) => tag.includes("NotificationReaderTaskService")) ?? "";
    expect(task).toContain('android:name="expo.modules.notificationreader.NotificationReaderTaskService"');
    expect(task).toContain('android:exported="false"');
    expect(task).not.toContain("<intent-filter");
  });

  test("requests no runtime permission in the manifest", () => {
    expect(manifest).not.toContain("<uses-permission");
  });
});

describe("notification-reader task service", () => {
  test("builds its task config from the policy constants", () => {
    const task = kotlin("NotificationReaderTaskService.kt");
    expect(task).toContain("HeadlessJsTaskService");
    expect(task).toMatch(
      /HeadlessJsTaskConfig\(\s*CapturePolicy\.TASK_NAME,[\s\S]*?CapturePolicy\.TASK_TIMEOUT_MS,\s*CapturePolicy\.TASK_ALLOWED_IN_FOREGROUND/,
    );
    const policy = kotlin("CapturePolicy.kt");
    expect(policy).toContain('TASK_NAME = "notification-reader-captured"');
    expect(policy).toContain("TASK_TIMEOUT_MS = 30_000L");
    expect(policy).toContain("TASK_ALLOWED_IN_FOREGROUND = true");
  });

  test("the listener swallows every failure so a failed start leaves the entry queued", () => {
    const service = kotlin("NotificationReaderService.kt");
    expect(service).toContain("catch (");
    expect(service).toContain("NotificationReaderTaskService");
  });
});
