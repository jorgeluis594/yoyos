import { declaredFeatures } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { runFeaturesCommand } from "@core/src/features/business-features/presentation/features-command";

// The administrator connection only, never DATABASE_URL: the application role cannot write the table.
const connectionString = process.env.MIGRATION_DATABASE_URL;

process.exitCode = await runFeaturesCommand({
  args: process.argv.slice(2),
  declared: declaredFeatures,
  store: connectionString ? createFeatureSwitchStore(connectionString) : null,
  print: (text) => process.stdout.write(`${text}\n`),
  fail: (text) => console.error(text),
});
process.exit();
