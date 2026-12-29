/**
 * WA-14 (review M3): the parts of IT-BLD-06 and IT-BLD-08 that need no SDK, Gradle, Xcode or device. Expo's own
 * autolinking resolves the module from the app's lockfile-installed packages; the repository ignores every
 * generated artifact; the consuming builds refuse to continue without them. Whether Gradle or CocoaPods then
 * load the module is NOT demonstrated here (no native build was run).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

const moduleDir = __dirname;
const appDir = join(moduleDir, "../..");
const read = (path: string) => readFileSync(join(moduleDir, path), "utf8");

describe("IT-BLD-06 the local module is integrated with the app's own packages", () => {
  const resolve = (platform: "android" | "ios") => {
    const raw = execFileSync(join(appDir, "node_modules/.bin/expo-modules-autolinking"), ["resolve", "--platform", platform, "--json"], { cwd: appDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const modules = (JSON.parse(raw) as { modules: { packageName: string }[] }).modules;
    return modules.find((entry) => entry.packageName === "@yoyos/whatsapp") as Record<string, unknown> | undefined;
  };

  test("Expo autolinking registers the Android module class and project", () => {
    const found = resolve("android") as { projects: { sourceDir: string; modules: { classifier: string }[] }[] } | undefined;
    expect(found?.projects[0].sourceDir).toBe(join(moduleDir, "android"));
    expect(found?.projects[0].modules.map((entry) => entry.classifier)).toEqual(["expo.modules.whatsapp.WhatsAppModule"]);
  });

  test("Expo autolinking registers the iOS pod and module class", () => {
    const found = resolve("ios") as { pods: { podName: string; podspecDir: string }[]; modules: { class: string }[] } | undefined;
    expect(found?.pods).toEqual([{ podName: "WhatsApp", podspecDir: join(moduleDir, "ios") }]);
    expect(found?.modules.map((entry) => entry.class)).toEqual(["WhatsAppModule"]);
  });

  test("the module brings no second React Native or package installation", () => {
    expect(existsSync(join(moduleDir, "node_modules"))).toBe(false);
    expect(existsSync(join(moduleDir, "pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(moduleDir, "package-lock.json"))).toBe(false);
    const manifest = JSON.parse(read("package.json")) as Record<string, unknown>;
    for (const field of ["dependencies", "devDependencies", "peerDependencies"]) expect(manifest[field]).toBeUndefined();
    expect(existsSync(join(appDir, "pnpm-lock.yaml"))).toBe(true); // the app's lockfile is the only one
  });

  test("the consuming builds vendor the local artifacts and stop when they are missing", () => {
    expect(read("android/build.gradle")).toContain("file('libs/WhatsAppGo.aar')");
    expect(read("android/build.gradle")).toMatch(/throw new GradleException\('WhatsAppGo\.aar is missing/);
    expect(read("android/build.gradle")).toContain("implementation(name: 'WhatsAppGo', ext: 'aar')");
    expect(read("ios/WhatsApp.podspec")).toContain("s.vendored_frameworks = 'Frameworks/WhatsAppGo.xcframework'");
    expect(read("ios/WhatsApp.podspec")).toMatch(/raise 'WhatsAppGo\.xcframework is missing/);
    expect(JSON.parse(read("expo-module.config.json"))).toEqual({
      platforms: ["android", "ios"], android: { modules: ["expo.modules.whatsapp.WhatsAppModule"] }, ios: { modules: ["WhatsAppModule"] },
    });
  });
});

describe("IT-BLD-08 generated artifacts and tool output stay out of Git", () => {
  const ignored = (path: string) => {
    try { execFileSync("git", ["check-ignore", "-q", path], { cwd: moduleDir }); return true; } catch { return false; }
  };
  test.each(["android/libs/WhatsAppGo.aar", "ios/Frameworks/WhatsAppGo.xcframework", "ios/Frameworks/WhatsAppGo.xcframework/Info.plist", ".generated/build-info.txt", ".generated/build.ABC123/gomobile"])("%s is ignored", (path) => {
    expect(ignored(path)).toBe(true);
  });
  test("nothing generated is tracked", () => {
    const tracked = execFileSync("git", ["ls-files", "android/libs", "ios/Frameworks", ".generated"], { cwd: moduleDir, encoding: "utf8" });
    expect(tracked).toBe("");
  });
  test("the Go build refuses a library without 16 KB pages", () => {
    const script = read("scripts/build-go.sh");
    expect(script).toContain("android_ldflags='-extldflags=-Wl,-z,max-page-size=16384'");
    expect(script.match(/-ldflags=\\?"\$android_ldflags/g)).toHaveLength(2); // the command and its recorded copy
    expect(script).toMatch(/check-release\.js" --libs .* \|\| fail/);
  });
  test("the build records the effective sources and tools, not a claim about the binaries", () => {
    const script = read("scripts/build-go.sh");
    for (const needle of ['echo "Go: $(go version)"', 'echo "whatsmeow: $expected_meow"', 'echo "x/mobile: $expected_mobile"', "source: $(git -C", 'echo "command: $android_bind"', "go version -m", "source-tree:"]) expect(script).toContain(needle);
  });
});

describe("IT-BLD-07 an update never reaches an APK with another native part", () => {
  // A copy of the app that the tests can change; its packages are the installed ones.
  let copy = "";
  let baseline: Runtime;
  type Runtime = { runtimeVersion: string; fingerprintSources: { type: string; filePath?: string; id?: string; contents?: string }[] };

  const runtime = (env: Record<string, string> = {}): Runtime => {
    const out = execFileSync(join(copy, "node_modules/.bin/expo-updates"), ["runtimeversion:resolve", "--platform", "android"], {
      cwd: copy, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NODE_ENV: "production", ANDROID_APPLICATION_ID: "", GOOGLE_SERVICES_JSON: "", ...env },
    });
    return JSON.parse(out) as Runtime;
  };
  /** The runtime with one file replaced or added; the copy is left as it was. */
  const runtimeWith = (path: string, change: (content: string) => string, env?: Record<string, string>) => {
    const file = join(copy, path);
    const before = existsSync(file) ? readFileSync(file, "utf8") : null;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, change(before ?? ""));
    try {
      return runtime(env).runtimeVersion;
    } finally {
      if (before === null) rmSync(file);
      else writeFileSync(file, before);
    }
  };
  const appended = (content: string) => `${content}\n// changed\n`;
  const appJson = (change: (expo: Record<string, any>) => void) => (content: string) => {
    const parsed = JSON.parse(content) as { expo: Record<string, any> };
    change(parsed.expo);
    return JSON.stringify(parsed);
  };

  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "yoyos-runtime-"));
    const left = new Set(["node_modules", "android", "ios", ".expo", ".env"]);
    cpSync(appDir, copy, {
      recursive: true,
      filter: (source) => !left.has(relative(appDir, source)) && relative(appDir, source) !== "modules/whatsapp/android/libs/WhatsAppGo.aar",
    });
    symlinkSync(join(appDir, "node_modules"), join(copy, "node_modules"));
    baseline = runtime();
  }, 120_000);
  afterAll(() => { rmSync(copy, { recursive: true, force: true }); });

  test("the runtime version comes from the native fingerprint, never from a typed value", () => {
    const { expo } = JSON.parse(readFileSync(join(appDir, "app.json"), "utf8")) as { expo: { runtimeVersion: unknown } };
    expect(expo.runtimeVersion).toEqual({ policy: "fingerprint" });
    expect(readFileSync(join(appDir, "app.config.js"), "utf8")).not.toMatch(/runtimeVersion/);
    expect(baseline.runtimeVersion).toMatch(/^[0-9a-f]{40}$/);
  });

  test("the runtime covers the Go sources, the WhatsApp patches and the Go build script", () => {
    const goSource = execFileSync("git", ["ls-files", "go/*.go", ":!*_test.go"], { cwd: moduleDir, encoding: "utf8" }).split("\n")[0];
    const patch = readdirSync(join(moduleDir, "patches"))[0];
    for (const path of [goSource, "go/go.mod", `patches/${patch}`, "scripts/build-go.sh", "android/build.gradle"]) {
      expect([path, runtimeWith(`modules/whatsapp/${path}`, appended)]).not.toEqual([path, baseline.runtimeVersion]);
    }
  }, 120_000);

  test("the runtime covers every local native module and the resolved version of every native package", () => {
    const covered = baseline.fingerprintSources.map((source) => source.filePath);
    // A folder without a module config holds no native code.
    const nativeModules = readdirSync(join(appDir, "modules")).filter((name) => existsSync(join(appDir, "modules", name, "expo-module.config.json")));
    for (const name of nativeModules) expect(covered).toContain(`modules/${name}/android`);
    const autolinked = baseline.fingerprintSources.filter((source) => /autolinking/i.test(source.id ?? "")).map((source) => source.contents).join();
    for (const resolved of [/expo-updates@\d+\.\d+\.\d+/, /expo-sqlite@\d+\.\d+\.\d+/, /react-native-reanimated@\d+\.\d+\.\d+/]) expect(autolinked).toMatch(resolved);
  });

  test("the runtime changes with a permission or a native module setting", () => {
    expect(runtimeWith("app.json", appJson((expo) => { expo.android.permissions = ["android.permission.ACCESS_FINE_LOCATION"]; }))).not.toBe(baseline.runtimeVersion);
    expect(runtimeWith("modules/whatsapp/android/src/main/AndroidManifest.xml", (content) => `${content}<!-- changed -->`)).not.toBe(baseline.runtimeVersion);
    expect(runtimeWith("modules/whatsapp/expo-module.config.json", (content) => JSON.stringify({ ...JSON.parse(content), coreFeatures: ["changed"] }))).not.toBe(baseline.runtimeVersion);
  }, 120_000);

  test("the runtime ignores the version, the version code, the Google services file, the project id and the generated Go library", () => {
    const same = baseline.runtimeVersion;
    expect(runtimeWith("app.json", appJson((expo) => { expo.android.versionCode = 1000; }))).toBe(same);
    expect(runtimeWith("app.json", appJson((expo) => { expo.version = "99.0"; }))).toBe(same);
    expect(runtimeWith("app.json", appJson((expo) => { expo.extra.eas.projectId = "0f8fad5b-d9cb-469f-a165-70867728950e"; }))).toBe(same);
    expect(runtimeWith("google-services.json", () => "{}", { GOOGLE_SERVICES_JSON: "./google-services.json" })).toBe(same);
    expect(runtimeWith("modules/whatsapp/android/libs/WhatsAppGo.aar", () => "generated")).toBe(same);
    const goTest = execFileSync("git", ["ls-files", "go/*_test.go"], { cwd: moduleDir, encoding: "utf8" }).split("\n")[0];
    expect(runtimeWith(`modules/whatsapp/${goTest}`, appended)).toBe(same);
    expect(runtimeWith("package.json", (content) => content.replace('"start": "expo start"', '"start": "expo start --clear"'))).toBe(same);
  }, 120_000);

  test("a test application uses its own update channel", () => {
    expect(runtime({ ANDROID_APPLICATION_ID: "com.yoyos.prueba" }).runtimeVersion).not.toBe(baseline.runtimeVersion);
    const channel = (testId: string) => execFileSync(process.execPath, ["-p", "require('./app.config.js').updates.requestHeaders['expo-channel-name']"], {
      cwd: appDir, encoding: "utf8", env: { ...process.env, ANDROID_APPLICATION_ID: testId },
    }).trim();
    expect(channel("")).toBe("production");
    expect(channel("com.yoyos.prueba")).toBe("test");
  }, 120_000);

  test("the build record carries a hash of the Go sources, patches and script", () => {
    expect(read("scripts/build-go.sh")).toContain('echo "inputs-sha256: $(input_hash)"');
  });
});
