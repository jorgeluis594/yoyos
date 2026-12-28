import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const compose = (file: string) => readFileSync(new URL(`../../../../../../${file}`, import.meta.url), "utf8");
const webService = (text: string) => text.slice(text.indexOf("\n  web:"), text.indexOf("\n  worker:") > 0 ? text.indexOf("\n  worker:") : undefined);
const workerService = (text: string) => text.slice(text.indexOf("\n  worker:"), text.indexOf("\nvolumes:"));
const invoicingVariables = (service: string) => service.split("\n").filter((line) => /^\s+(INVOICING_TOKEN_KEY|FACTPRO_API_URL|FACTPRO_ACCOUNT_TOKEN|FACTPRO_API_VERSION):/.test(line)).map((line) => line.trim());

test("both compose files hand the invoicing key and Factpro URL to the web service", () => {
  for (const file of ["compose.yaml", "compose.prod.yaml"]) {
    const web = webService(compose(file));
    expect(web, file).toMatch(/INVOICING_TOKEN_KEY: \$\{INVOICING_TOKEN_KEY:-/);
    expect(web, file).toMatch(/FACTPRO_API_URL: \$\{FACTPRO_API_URL:-/);
    expect(web, file).toMatch(/FACTPRO_API_VERSION: \$\{FACTPRO_API_VERSION:-v2\}/);
  }
});

test("local development never defaults to a real Factpro host, and production defaults to lorito-killer's", () => {
  const url = (file: string) => /FACTPRO_API_URL: \$\{FACTPRO_API_URL:-([^}]*)\}/.exec(webService(compose(file)))?.[1];
  expect(url("compose.yaml")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v2$/);
  expect(url("compose.prod.yaml")).toBe("https://dev.factpro.la/api/v2");
  expect(readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")).toMatch(/^FACTPRO_API_URL=$/m);
});

test("the worker, which runs the submission checks job, carries the same invoicing variables and defaults as web in both compose files", () => {
  for (const file of ["compose.yaml", "compose.prod.yaml"]) {
    const web = invoicingVariables(webService(compose(file)));
    expect(web, file).toHaveLength(4);
    expect(invoicingVariables(workerService(compose(file))), file).toEqual(web);
  }
});

test("the account token has a dead default in development and an empty one in production, for web and worker", () => {
  for (const service of [webService, workerService]) {
    expect(/FACTPRO_ACCOUNT_TOKEN: \$\{FACTPRO_ACCOUNT_TOKEN:-([^}]*)\}/.exec(service(compose("compose.yaml")))?.[1]).toBe("dev-account-token-unused");
    expect(/FACTPRO_ACCOUNT_TOKEN: \$\{FACTPRO_ACCOUNT_TOKEN:-([^}]*)\}/.exec(service(compose("compose.prod.yaml")))?.[1]).toBe("");
  }
});

test("INVOICING_ENABLED defaults to false in every compose file, for web and worker", () => {
  for (const service of [webService, workerService]) {
    expect(/INVOICING_ENABLED: \$\{INVOICING_ENABLED:-([^}]*)\}/.exec(service(compose("compose.yaml")))?.[1]).toBe("false");
    expect(/INVOICING_ENABLED: \$\{INVOICING_ENABLED:-([^}]*)\}/.exec(service(compose("compose.prod.yaml")))?.[1]).toBe("false");
  }
  expect(readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")).toMatch(/^INVOICING_ENABLED=/m);
});

test("the worker has the email and alert variables in compose.yaml, with defaults that never stop it", () => {
  const worker = workerService(compose("compose.yaml"));
  for (const variable of ["INVOICING_ALERT_EMAIL", "INVOICING_ALERT_ATTEMPTS", "EMAIL_TRANSPORT", "EMAIL_FROM", "RESEND_API_KEY", "SMTP_PORT"]) {
    expect(worker, variable).toMatch(new RegExp(`${variable}: \\$\\{${variable}:-`));
  }
  expect(worker).toMatch(/SMTP_HOST: mailpit/);
  expect(readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")).toMatch(/^INVOICING_ALERT_EMAIL=$/m);
});
