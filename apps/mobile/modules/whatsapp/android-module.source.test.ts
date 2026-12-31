/**
 * Static checks over the Kotlin and manifest sources of the Android module: they do not run Android, Gradle or
 * WhatsApp. Behaviour is covered by the JVM and instrumented tests under android/src/test and android/src/androidTest.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "android", "src");
const kotlin = (name: string) => readFileSync(join(root, "main", "java", "expo", "modules", "whatsapp", name), "utf8");
const manifest = readFileSync(join(root, "main", "AndroidManifest.xml"), "utf8");
const module = kotlin("WhatsAppModule.kt");

/** Text of `fun name(...) { ... }` or `AsyncFunction("name") { ... }` up to its balanced closing brace. */
function body(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`missing ${marker}`);
  const open = source.indexOf("{", source.indexOf(")", start) >= 0 ? start : start);
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(open, index + 1);
  }
  throw new Error(`unbalanced ${marker}`);
}
const allMainSources = () =>
  readdirSync(join(root, "main", "java", "expo", "modules", "whatsapp")).map((name) => kotlin(name)).join("\n") + manifest;

describe("no reception with the app closed", () => {
  test("the manifest asks only for the internet and declares no component", () => {
    expect([...manifest.matchAll(/android:name="([^"]+)"/g)].map((match) => match[1])).toEqual(["android.permission.INTERNET"]);
    expect(manifest).not.toContain("<application");
  });
  test("nothing starts a service, posts a notification or schedules work to receive later", () => {
    expect(allMainSources()).not.toMatch(/startForeground|startService|createNotificationChannel|\.notify\(|BOOT_COMPLETED|AlarmManager|JobScheduler|WorkManager/);
  });
  test("the module follows the screen and removes the notification channel of earlier versions", () => {
    const created = body(module, "OnCreate");
    expect(created).toContain("ConnectionRuntime.observeScreen()");
    expect(created).toContain("ConnectionRuntime.removeServiceChannel(it)");
    expect(body(module, "fun removeServiceChannel")).toContain('deleteNotificationChannel("whatsapp-connection")');
  });
  test("a connection accepted with the app out of the screen is also ended", () => {
    expect(body(module, 'AsyncFunction("connect")')).toContain("ConnectionRuntime.screen.connected()");
  });
});

describe("screens do not own the client", () => {
  test("destroying the JavaScript runtime only detaches emit", () => {
    expect(body(module, "fun runtimeDestroyed")).not.toMatch(/stop|disconnect|close/);
    expect(module).toContain("OnDestroy { synchronized(ConnectionRuntime.lock) { ConnectionRuntime.runtimeDestroyed() } }");
  });
});

describe("the module's own queues", () => {
  const definition = module.slice(module.indexOf("override fun definition()"));
  const functions = [...definition.matchAll(/AsyncFunction\("(\w+)"\)( Coroutine)?/g)];
  test("every WhatsApp AsyncFunction is a Coroutine, so none uses Expo's shared AsyncFunctionQueue", () => {
    expect(functions.map((match) => match[1])).toEqual(expect.arrayContaining(["initialize", "connect", "disconnect", "logout", "readInbox", "deleteInboxEntries", "completeMessages", "downloadImage", "deleteDownloadedImage", "probe", "newOutgoingMessage", "sendText"]));
    expect(functions.filter((match) => match[2] === undefined).map((match) => match[1])).toEqual([]);
  });
  test("every WhatsApp AsyncFunction runs on the module's own dispatcher", () => {
    for (const name of ["initialize", "connect", "disconnect", "logout", "probe"]) {
      expect(body(definition, `AsyncFunction("${name}")`).slice(0, 200)).toContain("withContext(WhatsAppDispatchers.control)");
    }
    for (const name of ["readInbox", "deleteInboxEntries", "completeMessages"]) {
      expect(body(definition, `AsyncFunction("${name}")`).slice(0, 200)).toContain("withContext(WhatsAppDispatchers.inbox)");
    }
    for (const name of ["downloadImage", "deleteDownloadedImage"]) expect(body(definition, `AsyncFunction("${name}")`)).toContain("ImageOperations.run");
  });
  test("the drain has its own queue and takes no runtime lock, so a logout waiting for the remote unlink cannot stall it", () => {
    expect(module).toMatch(/val control: CoroutineDispatcher/);
    expect(module).toMatch(/val inbox: CoroutineDispatcher/);
    for (const name of ["readInbox", "deleteInboxEntries", "completeMessages"]) expect(body(definition, `AsyncFunction("${name}")`).slice(0, 900)).not.toContain("ConnectionRuntime.lock");
  });
  test("a send has its own queue and takes no runtime lock, so disconnecting and the inbox do not wait for it", () => {
    const send = body(definition, 'AsyncFunction("sendText")');
    expect(send.slice(0, 200)).toContain("withContext(WhatsAppDispatchers.send)");
    expect(send).not.toContain("ConnectionRuntime.lock");
  });
  test("image calls read the image session without the runtime lock, so a logout cannot block Expo's shared queue", () => {
    expect(module).toMatch(/@Volatile var images: ImageSession\?/);
    for (const name of ["downloadImage", "deleteDownloadedImage"]) expect(body(definition, `AsyncFunction("${name}")`)).not.toContain("ConnectionRuntime.lock");
  });
  test("messageReceived and the consumer functions are gone; inboxChanged is the only message event", () => {
    expect(module).toContain('Events("qr", "connectionChanged", "inboxChanged", "error")');
    expect(module).not.toMatch(/confirmMessageStored|setMessageConsumer|removeMessageConsumer|messageReceived|PublicDeliveryEvents|openDelivery/);
  });
});

describe("IT-INI-08 and IT-CFG-03 adoption and persisted options", () => {
  test("initialize adopts the existing session and opening reads options from the container", () => {
    const open = body(module, "fun openConnection");
    expect(open).toContain("if (session != null) return null");
    expect(open).toContain('limits.getLong("maxRecoveryBufferBytes")');
  });
  test("the native code does not read .env or bundle variables", () => {
    expect(allMainSources()).not.toMatch(/EXPO_PUBLIC|\.env\b|BuildConfig/);
  });
});
