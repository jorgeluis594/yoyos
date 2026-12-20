/** The only place that names the chat provider: the address that opens the buyer's chat with the message already written. */
export function chatSendUrl(phone: string, text: string): string {
  const digits = phone.replace(/\D/gu, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
