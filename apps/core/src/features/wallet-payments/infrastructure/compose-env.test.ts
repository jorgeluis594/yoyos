import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (file: string) => readFileSync(new URL(`../../../../../../${file}`, import.meta.url), "utf8");
const service = (text: string, name: string) => {
  const start = text.indexOf(`\n  ${name}:`);
  const next = text.slice(start + 1).search(/\n {2}[a-z_]+:\n|\nvolumes:/);
  return text.slice(start, next < 0 ? undefined : start + 1 + next);
};

test("web and worker carry the sender key in both compose files, empty by default only in production", () => {
  for (const file of ["compose.yaml", "compose.prod.yaml"]) {
    for (const name of ["web", "worker"]) {
      const value = /WALLET_PAYMENT_SENDER_KEY: \$\{WALLET_PAYMENT_SENDER_KEY:-([^}]*)\}/.exec(service(read(file), name))?.[1];
      expect(value, `${file} ${name}`).toBeDefined();
      expect(value === "", `${file} ${name}`).toBe(file === "compose.prod.yaml");
    }
  }
  expect(readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")).toMatch(/^WALLET_PAYMENT_SENDER_KEY=$/m);
});
