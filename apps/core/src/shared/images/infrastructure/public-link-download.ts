import { promises as dnsPromises } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, buildConnector, request } from "undici";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { imageUploadLimits } from "@shared/contracts/images";
import { isPublicAddress } from "@core/src/shared/images/infrastructure/public-address";
import type { DownloadedBytes, PhotoLinkRefusal, PublicLinkDownload } from "@core/src/shared/images/application/link-images";

const maxRedirects = 3;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const notPublicCode = "YOYOS_NOT_PUBLIC";

type Refusal = Readonly<{ code: PhotoLinkRefusal; message: string }>;
const refuse = (code: PhotoLinkRefusal, message: string) => err<Refusal>({ code, message });

/**
 * The parameters exist for tests only: nothing reads the environment, so no configuration can switch off TLS verification or the public-address check.
 * `connectTarget` sends every connection to a local server after the resolved addresses passed the check.
 */
export type PublicLinkDownloadOptions = Readonly<{
  resolve?: (host: string) => Promise<readonly string[]>;
  connectOptions?: Readonly<{ ca?: string | Buffer | readonly (string | Buffer)[] }>;
  connectTarget?: Readonly<{ address: string; port: number }>;
}>;

/** c-ares resolution (off the libuv threadpool, ignoring /etc/hosts) of both families. */
async function resolveWithCares(host: string): Promise<readonly string[]> {
  const [v4, v6] = await Promise.allSettled([dnsPromises.resolve4(host), dnsPromises.resolve6(host)]);
  return [...(v4.status === "fulfilled" ? v4.value : []), ...(v6.status === "fulfilled" ? v6.value : [])];
}

function hasCode(cause: unknown, code: string): boolean {
  for (let current: unknown = cause, depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    if ("code" in current && current.code === code) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

function createCheckedLookup(resolve: (host: string) => Promise<readonly string[]>, target: PublicLinkDownloadOptions["connectTarget"]): LookupFunction {
  return (hostname, options, callback) => {
    void (async () => {
      const addresses = await resolve(hostname).catch(() => [] as readonly string[]);
      if (!addresses.length) throw Object.assign(new Error("The host did not resolve"), { code: "ENOTFOUND" });
      if (!addresses.every(isPublicAddress)) throw Object.assign(new Error("The host resolves to a non-public address"), { code: notPublicCode });
      // The socket connects to an address that was checked here; there is no second resolution.
      const address = target?.address ?? addresses[0]!;
      return { address, family: isIP(address) === 6 ? 6 : 4 };
    })().then(
      (found) => (options.all ? (callback as unknown as (error: null, all: unknown) => void)(null, [found]) : callback(null, found.address, found.family)),
      (error: Error) => callback(error, "", 4),
    );
  };
}

/** Parses the rules of step 1: https only, no userinfo, port empty or 443. */
function checkLink(link: URL): Result<URL, Refusal> {
  if (link.protocol !== "https:" || link.username || link.password || (link.port !== "" && link.port !== "443")) return refuse("not_https", "Only https links on port 443 without credentials are allowed");
  const host = link.hostname.startsWith("[") ? link.hostname.slice(1, -1) : link.hostname;
  if (isIP(host) && !isPublicAddress(host)) return refuse("not_public", "The link points to a private address");
  return ok(link);
}

type Body = AsyncIterable<Uint8Array> & { destroy: (error?: Error) => unknown; on: (event: "error", listener: () => void) => unknown };

/** Closes a body we stop reading; destroying it reports an abort that nobody is waiting for. */
function discard(body: Body): void {
  body.on("error", () => undefined);
  body.destroy();
}

async function readBody(body: Body, announced: number | null): Promise<Result<DownloadedBytes, Refusal>> {
  const max = imageUploadLimits.maxBytes;
  if (announced !== null && announced > max) { discard(body); return refuse("too_large", "The image is larger than the limit"); }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.byteLength;
    if (total > max) { discard(body); return refuse("too_large", "The image is larger than the limit"); }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return ok({ bytes });
}

export function createPublicLinkDownload(options: PublicLinkDownloadOptions = {}): PublicLinkDownload {
  const resolve = options.resolve ?? resolveWithCares;
  const lookup = createCheckedLookup(resolve, options.connectTarget);
  const base = buildConnector({ ...options.connectOptions, lookup });
  const connect: buildConnector.connector = options.connectTarget
    ? (connectOptions, callback) => base({ ...connectOptions, port: String(options.connectTarget!.port) }, callback)
    : base;

  return async (start, signal) => {
    // One agent per download, passed as the dispatcher of every hop; no global or environment proxy is honored.
    const agent = new Agent({ connect });
    let link = start;
    try {
      for (let hop = 0; ; hop += 1) {
        const checked = checkLink(link);
        if (!checked.success) return checked;
        const response = await request(link, { dispatcher: agent, method: "GET", signal, headers: { "user-agent": "YoyosImageFetcher/1.0", accept: "image/jpeg, image/png, image/webp" } });
        const { statusCode } = response;
        if (redirectStatuses.has(statusCode)) {
          const location = response.headers.location;
          discard(response.body);
          if (hop >= maxRedirects || typeof location !== "string") return refuse("unreachable", "Too many redirects");
          try { link = new URL(location, link); } catch { return refuse("unreachable", "The redirect is not a valid link"); }
          continue;
        }
        if (statusCode < 200 || statusCode >= 300) { discard(response.body); return refuse("http_status", `The link answered ${statusCode}`); }
        const announced = Number(response.headers["content-length"]);
        return await readBody(response.body, Number.isFinite(announced) && response.headers["content-length"] !== undefined ? announced : null);
      }
    } catch (cause) {
      if (signal.aborted) return refuse("timeout", "The download took too long");
      if (hasCode(cause, notPublicCode)) return refuse("not_public", "The link points to a private address");
      return refuse("unreachable", "The link could not be reached");
    } finally {
      void agent.destroy();
    }
  };
}
