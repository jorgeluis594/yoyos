import { z } from "zod";
import { customerEditRequestSchema, customerEditStatus, type CustomerEditResult } from "@shared/contracts/customer-detail";
import { editCustomer } from "@core/src/features/customers/composition";
import { parseCustomerDocument, parseCustomerName, parseCustomerPhone, type CustomerId } from "@core/src/features/customers/domain/customer";
import { parseCustomerRevision } from "@core/src/features/customers/domain/customer-revision";
import { toCustomerDetailJson } from "@core/src/features/customers/presentation/customer-section-json";

type Field = Extract<CustomerEditResult, { kind: "invalid" }>["fields"][number];
export type CustomerEditAnswer = Readonly<{ status: number; body: CustomerEditResult }>;

const answer = (body: CustomerEditResult): CustomerEditAnswer => ({ status: customerEditStatus[body.kind], body });
const fieldOf = (key: unknown): Field[] => key === "name" || key === "phone" || key === "document" ? [key] : [];

/**
 * The detail route's action: the JSON body of **Guardar** to one of six answers. A body that is not what the dialog sends is `invalid`;
 * a malformed id answers like a customer that does not exist.
 */
export async function runCustomerEdit(input: Readonly<{ customerId: string; body: unknown }>, access: Readonly<{ companyId: string; userId: string }>): Promise<CustomerEditAnswer> {
  if (!z.uuid().safeParse(input.customerId).success) return answer({ kind: "not_found" });
  const request = customerEditRequestSchema.safeParse(input.body);
  if (!request.success) return answer({ kind: "invalid", fields: [...new Set(request.error.issues.flatMap((issue) => fieldOf(issue.path[0])))] });
  const { revision, name, phone, document } = request.data;
  const parsedRevision = parseCustomerRevision(revision);
  const parsedName = name === undefined ? null : parseCustomerName(name);
  const parsedPhone = phone === undefined || phone === null ? null : parseCustomerPhone(phone);
  const parsedDocument = document === undefined || document === null ? null : parseCustomerDocument(document);
  const invalid: Field[] = [...parsedName?.success === false ? ["name" as const] : [], ...parsedPhone?.success === false ? ["phone" as const] : [], ...parsedDocument?.success === false ? ["document" as const] : []];
  if (!parsedRevision.success || invalid.length > 0) return answer({ kind: "invalid", fields: invalid });
  const saved = await editCustomer({
    customerId: input.customerId as CustomerId, revision: parsedRevision.data,
    ...parsedName?.success ? { name: parsedName.data } : {},
    ...phone === null ? { phone: null } : parsedPhone?.success ? { phone: parsedPhone.data } : {},
    ...document === null ? { document: null } : parsedDocument?.success ? { document: parsedDocument.data } : {},
  }, access);
  if (saved.success) return answer({ kind: "saved", customer: toCustomerDetailJson(saved.data.customer, saved.data.revision) });
  const { error } = saved;
  switch (error.code) {
    case "CUSTOMER_CHANGED": return answer({ kind: "changed", customer: toCustomerDetailJson(error.current, error.revision) });
    case "CUSTOMER_IDENTITY_TAKEN": return answer({ kind: "taken", phoneOwner: error.phoneOwner, documentOwner: error.documentOwner });
    case "IDENTIFIER_REQUIRED": return answer({ kind: "invalid", fields: ["identifier"] });
    case "CUSTOMER_NOT_FOUND": return answer({ kind: "not_found" });
    default: return answer({ kind: "unavailable" });
  }
}
