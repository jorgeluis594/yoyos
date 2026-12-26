/** A conversation takes the whole screen, without the menu; its order, opened from it, keeps it. */
export const isConversationPath = (pathname: string) => /^\/whatsapp\/chats\/(?!order\/)[^/]+$/.test(pathname);
