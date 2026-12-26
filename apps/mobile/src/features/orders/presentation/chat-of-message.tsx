import { createContext, useContext } from "react";

/** The chat of this phone that has a buyer's message, or null when it has none. */
export type FindChatOfMessage = (companyId: string, coreMessageId: string) => Promise<string | null>;

/** The app gives the lookup: the WhatsApp feature depends on this one, so this one cannot import it. */
const ChatOfMessageContext = createContext<FindChatOfMessage>(async () => null);
export const ChatOfMessageProvider = ChatOfMessageContext.Provider;
export const useFindChatOfMessage = () => useContext(ChatOfMessageContext);
