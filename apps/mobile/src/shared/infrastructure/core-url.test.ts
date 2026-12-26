const release = (url: string) => {
  process.env.EXPO_PUBLIC_CORE_URL = url;
  let loaded = "";
  jest.isolateModules(() => { loaded = jest.requireActual<typeof import("./core-url")>("./core-url").coreUrl; });
  return loaded;
};

test("a release build accepts a local core over HTTP and rejects any other HTTP address", () => {
  const globals = globalThis as unknown as { __DEV__: boolean };
  const previous = { dev: globals.__DEV__, url: process.env.EXPO_PUBLIC_CORE_URL };
  globals.__DEV__ = false;
  try {
    expect(release("http://localhost:3000")).toBe("http://localhost:3000");
    expect(release("https://app.yoyos.lat/")).toBe("https://app.yoyos.lat");
    for (const url of ["http://app.yoyos.lat", "http://192.168.0.10:3000", "http://localhost.example.com", "http://localhost@example.com"]) {
      expect(() => release(url)).toThrow("HTTPS");
    }
  } finally {
    globals.__DEV__ = previous.dev;
    process.env.EXPO_PUBLIC_CORE_URL = previous.url;
  }
});
