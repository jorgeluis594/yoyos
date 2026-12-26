/** Where a buyer's message is on this phone. The runtime is imported when asked, as it opens native modules that only a screen with a point to open needs. */
export async function findChatOfMessage(companyId: string, coreMessageId: string): Promise<string | null> {
  try {
    const { getWhatsAppRuntime } = await import("@mobile/composition/whatsapp-runtime");
    const { parseCompanyId, parseCoreMessageId } = await import("@mobile/features/whatsapp/domain/ids");
    const company = parseCompanyId(companyId);
    const message = parseCoreMessageId(coreMessageId);
    if (!company.success || !message.success) return null;
    const found = await (await getWhatsAppRuntime()).store.findByCoreMessageId(company.data, message.data);
    return found.success ? found.data?.chatId ?? null : null;
  } catch { return null; }
}
