import { userInfo } from "node:os";
import { parseTraceReaders, readTokenFromInput, readTokenFromTerminal } from "@core/src/shared/infrastructure/reader-token";
import { listConfiguredTaxDocumentProblems } from "@core/src/features/invoicing/tax-document-problems-composition";
import { runTaxDocumentsReport } from "@core/src/features/invoicing/presentation/tax-documents-command";

process.exitCode = await runTaxDocumentsReport({
  args: process.argv.slice(2),
  readers: parseTraceReaders(process.env.TRACE_READERS),
  token: () => process.stdin.isTTY ? readTokenFromTerminal(process.stdin, process.stderr) : readTokenFromInput(process.stdin),
  osUser: userInfo().username,
  report: listConfiguredTaxDocumentProblems,
  print: (text) => process.stdout.write(text),
  fail: (text) => console.error(text),
});
process.exit();
