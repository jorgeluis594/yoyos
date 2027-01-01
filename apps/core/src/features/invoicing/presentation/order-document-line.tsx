import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { z } from "zod";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { Button } from "@core/app/components/ui/button";
import { requestJson } from "@core/app/lib/request";

/** While the document is being issued the page reads the order again every 5 s, for at most 1 minute (initial values, adjustable). */
const preparingPauseMs = 5000;
const preparingReads = 12;

export type OrderDocumentLineProps = Readonly<{
  /** What Yoyos did by itself about the document; `null` when there is nothing or it could not be read. */
  taxDocument: OrderTaxDocumentJson | null;
  orderId: string;
  /** The order already has a boleta or factura on screen: no line says that it is missing. */
  hasDocument: boolean;
  /** The order's data changed: the page reads it again. */
  onRead: () => void;
}>;

/** The send button that sits next to the document's number, and the one line under the header. */
export function useOrderDocumentLine({ taxDocument, orderId, hasDocument, onRead }: OrderDocumentLineProps): Readonly<{ send: ReactNode; line: ReactNode }> {
  const { t } = useTranslation();
  // The line goes away as soon as the chat opens, before the page reads the order again.
  const [handedOver, setHandedOver] = useState<string | null>(null);

  const preparing = taxDocument?.preparing === true;
  const read = useRef(onRead);
  useEffect(() => { read.current = onRead; });
  // If it cannot be recorded the line comes back, which is the truth.
  const { mutate: recordHandedOver } = useMutation({
    mutationFn: (id: string) => requestJson(`/api/orders/${id}/tax-document/handed-over`, z.null(), { method: "POST" }),
    onSuccess: () => read.current(),
    onError: () => setHandedOver(null),
  });
  useEffect(() => {
    if (!preparing) return;
    let reads = 0;
    const timer = window.setInterval(() => { read.current(); if (++reads >= preparingReads) window.clearInterval(timer); }, preparingPauseMs);
    return () => window.clearInterval(timer);
  }, [preparing]);

  if (!taxDocument) return { send: null, line: null };
  const { document: issued, send, notIssued } = taxDocument;

  const open = (sendUrl: string) => {
    // `noopener` is not passed: it would make `window.open` answer null and hide a blocked tab, which records nothing.
    const tab = window.open(sendUrl, "_blank");
    if (tab === null) return;
    tab.opener = null;
    setHandedOver(orderId);
    recordHandedOver(orderId);
  };

  const type = issued ? t(`saleDocument.type.${issued.kind}`) : "";
  const sendUrl = send?.sendUrl;
  const button = issued && sendUrl ? <Button type="button" variant="link" size="inline" className="font-normal no-underline hover:underline" onClick={() => open(sendUrl)}>
    <Send className="size-3.5" aria-hidden="true" />{t("saleDocument.send.button", { type })}</Button> : null;

  const sendLine = issued && (send?.line === "to_send" || send?.line === "no_phone") && handedOver !== orderId ? t(`saleDocument.send.${send.line}`, { type }) : null;
  const missing = notIssued && !hasDocument ? t(`saleDocument.notIssued.${notIssued.reason}`, { type: t(`saleDocument.type.${notIssued.kind}`) }) : null;
  const text = sendLine ?? missing;
  return { send: button, line: text ? <p className="text-sm" data-testid="order-document-line">{text}</p> : null };
}
