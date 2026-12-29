import { createInterface } from "node:readline/promises";
import { accountDeletion, businessEraser } from "@core/src/features/account-deletion/composition";
import { runDeletionCommand } from "@core/src/features/account-deletion/presentation/deletion-command";

// The administrator connection only for a business, never DATABASE_URL: the application role cannot delete all of it.
const connectionString = process.env.MIGRATION_DATABASE_URL;

async function ask(question: string): Promise<string> {
  // Without a terminal nobody can confirm, so nothing is deleted.
  if (!process.stdin.isTTY) { console.error("Ejecútalo en una terminal interactiva (docker exec -it) para confirmar."); return ""; }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return await terminal.question(question); } finally { terminal.close(); }
}

process.exitCode = await runDeletionCommand({
  args: process.argv.slice(2),
  accounts: accountDeletion,
  businesses: connectionString ? businessEraser(connectionString) : null,
  ask,
  print: (text) => process.stdout.write(`${text}\n`),
  fail: (text) => console.error(text),
});
process.exit();
