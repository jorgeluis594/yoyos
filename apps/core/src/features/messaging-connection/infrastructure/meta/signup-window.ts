/** Meta's Embedded Signup window. Browser only: it loads Meta's script, opens the window and waits for its two answers. */
import { z } from "zod";

export type SignupOutcome =
  | Readonly<{ kind: "finished"; code: string; externalAccountId: string; externalNumberId: string }>
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "not_opened" }>
  | Readonly<{ kind: "incomplete" }>;
export type SignupWindow = Readonly<{ prepare: () => void; open: () => Promise<SignupOutcome> }>;
export type SignupConfig = Readonly<{ appId: string; configurationId: string; apiVersion: string }>;

type FacebookSdk = Readonly<{
  init: (options: Readonly<Record<string, unknown>>) => void;
  login: (callback: (response: unknown) => void, options: Readonly<Record<string, unknown>>) => void;
}>;
type MetaWindow = Window & { FB?: FacebookSdk; fbAsyncInit?: () => void };

const scriptUrl = "https://connect.facebook.net/en_US/sdk.js";
const loadLimitMs = 10_000;
/** How long the second answer is waited for after the first of `FB.login`: Meta does not document their order. */
const answerLimitMs = 3_000;

const messageSchema = z.object({ type: z.literal("WA_EMBEDDED_SIGNUP"), event: z.string(), data: z.unknown().optional() });
const finishEvents = ["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"];
const finishSchema = z.object({ messaging_account_ids: z.tuple([z.string().min(1)]), phone_number_id: z.string().min(1) });
const loginSchema = z.object({ authResponse: z.object({ code: z.string().min(1) }) });

/** What the window's messages said: a finish with its identifiers, a finish without them, or any other event (a closing or an error). */
type Message = Readonly<{ kind: "finish"; numbers: z.infer<typeof finishSchema> | null }> | Readonly<{ kind: "other" }>;

function fromMeta(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === "https:" && (hostname === "facebook.com" || hostname.endsWith(".facebook.com"));
  } catch {
    return false;
  }
}

function readMessage(data: unknown): Message | null {
  let body = data;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { return null; }
  }
  const message = messageSchema.safeParse(body);
  if (!message.success) return null;
  if (!finishEvents.includes(message.data.event)) return { kind: "other" };
  const numbers = finishSchema.safeParse(message.data.data);
  return { kind: "finish", numbers: numbers.success ? numbers.data : null };
}

function outcome(code: string | null, message: Message | null): SignupOutcome {
  const finish = message?.kind === "finish" ? message : null;
  if (code === null) return { kind: finish ? "incomplete" : "cancelled" };
  if (!finish?.numbers) return { kind: "incomplete" };
  return { kind: "finished", code, externalAccountId: finish.numbers.messaging_account_ids[0], externalNumberId: finish.numbers.phone_number_id };
}

/** Opens the window and settles with its two answers: the code of `FB.login` and the window's message. */
function launch(sdk: FacebookSdk, config: SignupConfig): Promise<SignupOutcome> {
  return new Promise((resolve) => {
    let message: Message | null = null;
    let answered = false;
    let code: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: SignupOutcome) => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      resolve(result);
    };
    // With both answers, or with no code and a message that already says it was not finished, there is nothing to wait for.
    const settle = () => {
      if (answered && message !== null && (message.kind === "finish" || code === null)) finish(outcome(code, message));
    };
    function receive(event: MessageEvent) {
      if (!fromMeta(event.origin)) return;
      const read = readMessage(event.data);
      // A later message never hides a finish.
      if (read === null || message?.kind === "finish") return;
      message = read;
      settle();
    }
    window.addEventListener("message", receive);

    // A blocked window leaves no trace in the script: its `window.open` is watched during the call.
    const openWindow = window.open;
    let blocked = false;
    window.open = (...args) => {
      const opened = openWindow.apply(window, args);
      if (!opened) blocked = true;
      return opened;
    };
    try {
      sdk.login((response) => {
        const login = loginSchema.safeParse(response);
        code = login.success ? login.data.authResponse.code : null;
        answered = true;
        timer = setTimeout(() => finish(outcome(code, message)), answerLimitMs);
        settle();
      }, { config_id: config.configurationId, response_type: "code", override_default_response_type: true, extras: { version: "v5" } });
    } catch {
      blocked = true;
    } finally {
      window.open = openWindow;
    }
    if (blocked) finish({ kind: "not_opened" });
  });
}

export function createSignupWindow(config: SignupConfig | null): SignupWindow {
  let sdk: FacebookSdk | null = null;
  let loading: Promise<FacebookSdk | null> | null = null;

  const initialized = (found: FacebookSdk, settings: SignupConfig) => {
    found.init({ appId: settings.appId, version: settings.apiVersion, autoLogAppEvents: false, xfbml: false });
    sdk = found;
    return found;
  };

  function load(settings: SignupConfig): Promise<FacebookSdk | null> {
    const target = window as MetaWindow;
    if (sdk) return Promise.resolve(sdk);
    if (target.FB) return Promise.resolve(initialized(target.FB, settings));
    loading ??= new Promise((resolve) => {
      const script = document.createElement("script");
      const settle = (found: FacebookSdk | null) => {
        clearTimeout(timer);
        delete target.fbAsyncInit;
        if (found) return resolve(initialized(found, settings));
        // The next press loads it again.
        script.remove();
        loading = null;
        resolve(null);
      };
      const timer = setTimeout(() => settle(null), loadLimitMs);
      target.fbAsyncInit = () => settle(target.FB ?? null);
      script.src = scriptUrl;
      script.async = true;
      script.crossOrigin = "anonymous";
      script.onerror = () => settle(null);
      document.head.append(script);
    });
    return loading;
  }

  return {
    prepare: () => { if (config) void load(config); },
    open: () => {
      if (!config) return Promise.resolve({ kind: "not_opened" });
      // With the script already there the window opens inside the press itself, so the browser does not block it.
      if (sdk) return launch(sdk, config);
      return load(config).then((found) => found ? launch(found, config) : { kind: "not_opened" });
    },
  };
}
