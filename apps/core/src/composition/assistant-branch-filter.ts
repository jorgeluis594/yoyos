import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import { findBranch, type StoreBranch } from "@core/src/features/assistants/domain/places";
import { branchRefusalMessage } from "@core/src/features/assistants/presentation/tools/place-texts";
import { salesReadFailureMessage } from "@core/src/features/assistants/presentation/tools/sales-texts";
import type { ReadStorePlaces } from "@core/src/composition/assistant-places";

export function placesReadFailure(tool: string, access: AssistantAccess, errorCode: string, message: string): ToolRunError {
  log.error({ event: "assistant_tool_failed", companyId: access.companyId, connectionId: access.connectionId, tool, errorCode }, "assistant_tool_failed");
  return { code: "FAILURE", message };
}

/** The branch a sales tool named, resolved once and before any sale is read; `null` when it named none. */
export async function namedBranch(
  written: string | undefined, access: AssistantAccess, tool: string, readPlaces: ReadStorePlaces,
): Promise<Result<StoreBranch | null, ToolRunError>> {
  if (written === undefined) return ok(null);
  const places = await readPlaces(access.companyId);
  if (!places.success) return err(placesReadFailure(tool, access, places.error.code, salesReadFailureMessage));
  const found = findBranch(written, places.data);
  return found.ok ? ok(found.place) : err({ code: "INVALID_INPUT", message: branchRefusalMessage(found.refusal) });
}
