import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const compose = (file: string) => readFileSync(new URL(`../../../../../../${file}`, import.meta.url), "utf8");
const webService = (text: string) => text.slice(text.indexOf("\n  web:"), text.indexOf("\n  worker:") > 0 ? text.indexOf("\n  worker:") : undefined);

test("both compose files hand the invoicing key and Factpro URL to the web service", () => {
  for (const file of ["compose.yaml", "compose.prod.yaml"]) {
    const web = webService(compose(file));
    expect(web, file).toMatch(/INVOICING_TOKEN_KEY: \$\{INVOICING_TOKEN_KEY:-/);
    expect(web, file).toMatch(/FACTPRO_API_URL: \$\{FACTPRO_API_URL:-/);
    expect(web, file).toMatch(/FACTPRO_API_VERSION: \$\{FACTPRO_API_VERSION:-v2\}/);
  }
});
