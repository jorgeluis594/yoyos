// Coolify's healthcheck command allows no quotes or parentheses, and node:24-slim has no curl or wget.
const response = await fetch("http://127.0.0.1:3000/health", { signal: AbortSignal.timeout(4_000) }).catch(() => undefined);
process.exit(response?.ok ? 0 : 1);
