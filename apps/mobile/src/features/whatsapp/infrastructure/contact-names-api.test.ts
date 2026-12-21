import { err, ok } from "@shared/functional";
import { contactNamesRequestSchema } from "@shared/contracts/contact-names";
import { createContactNamesApi } from "@mobile/features/whatsapp/infrastructure/contact-names-api";

const contact = { accountId: "1@lid", chatId: "2@lid" };

test("posts the contacts with the contract body and returns the names", async () => {
  const request = jest.fn(async () => ok({ version: 1, contacts: [{ ...contact, customerName: "Lucía Paredes" }] }));
  const found = await createContactNamesApi(request).findContactNames([contact]);
  expect(found).toEqual(ok([{ ...contact, customerName: "Lucía Paredes" }]));
  const [path, init] = request.mock.calls[0] as unknown as [string, RequestInit];
  expect(path).toBe("/api/contacts/names");
  expect(init.method).toBe("POST");
  expect(contactNamesRequestSchema.safeParse(JSON.parse(String(init.body))).success).toBe(true);
});

test("passes a transport failure on and rejects an answer outside the contract", async () => {
  const failure = err({ code: "SERVICE_UNAVAILABLE" as const, message: "down" });
  expect(await createContactNamesApi(async () => failure).findContactNames([contact])).toEqual(failure);
  const invalid = await createContactNamesApi(async () => ok({ version: 1, contacts: [{ ...contact, customerName: "" }] })).findContactNames([contact]);
  expect(invalid).toEqual(err({ code: "INVALID_RESPONSE", message: expect.any(String) }));
});

test("asks nothing when there are no contacts", async () => {
  const request = jest.fn();
  expect(await createContactNamesApi(request).findContactNames([])).toEqual(ok([]));
  expect(request).not.toHaveBeenCalled();
});
