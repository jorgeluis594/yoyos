/** An outgoing message just stored, as the recognition of a copy of Yoyos sees it. */
export type StoredOutgoing = Readonly<{ id: string; whatsappMessageId: string; text: string | null; receivedAt: Date }>;
