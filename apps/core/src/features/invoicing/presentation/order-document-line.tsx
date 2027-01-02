import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { z } from "zod";
import { orderTaxDocumentSchema, type OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { requestJson } from "@core/app/lib/request";

/** While the document is being issued it is read again every 5 s, at most 12 times, failed reads included (initial values, adjustable). */
const preparingPauseMs = 5000;
const preparingReads = 12;

export type OrderDocumentLineProps = Readonly<{
  /** What Yoyos did by itself about the document; `null` when there is nothing or it could not be read. */
  taxDocument: OrderTaxDocumentJson | null;
  orderId: string;
  /** The order already has a boleta or factura on screen: no line says that it is missing. */
  hasDocument: boolean;
  /** The document exists and the order still does not show it: reads it, so its number and menu appear with the line. */
  readDocument: (signal: AbortSignal) => Promise<void>;
}>;

/** The send button that sits next to the document's number, and the one line under the header: what it says about the document, or that it could not be read. */
export function useOrderDocumentLine({ taxDocument: loaded, orderId, hasDocument, readDocument }: OrderDocumentLineProps): Readonly<{ send: ReactNode; line: ReactNode }> {
  const { t } = useTranslation();
  // The line goes away as soon as the chat opens.
  const [handedOver, setHandedOver] = useState<string | null>(null);

  // The loader gives the first value; from then on the line reads its own route, so a read nobody asked for never loads the order again.
  const queryClient = useQueryClient();
  const queryKey = ["orders", orderId, "tax-document"];
  const reads = useRef(0);
  const { data: taxDocument = null, isError, errorUpdatedAt, dataUpdatedAt, refetch } = useQuery({ queryKey, initialData: loaded, refetchOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    refetchInterval: (query) => query.state.data?.preparing === true && reads.current < preparingReads && preparingPauseMs,
    queryFn: async ({ signal }): Promise<OrderTaxDocumentJson | null> => {
      reads.current += 1;
      const next = await requestJson(`/api/orders/${orderId}/tax-document`, orderTaxDocumentSchema, { signal });
      if (next.document && !hasDocument) await readDocument(signal);
      return next;
    } });
  const preparing = taxDocument?.preparing === true;
  useEffect(() => { if (!preparing) reads.current = 0; }, [preparing]);
  // The reads ran out and the last one failed. It stays said while it is tried again, until one read answers.
  const [unreadable, setUnreadable] = useState(false);
  useEffect(() => {
    if (!isError) setUnreadable(false);
    else if (reads.current >= preparingReads) setUnreadable(true);
  }, [isError, errorUpdatedAt, dataUpdatedAt]);
  const retry = () => { reads.current = 0; void refetch(); };
  // A new loader answer replaces what is shown; one that could not read the document does not.
  useEffect(() => {
    if (loaded) void queryClient.cancelQueries({ queryKey, exact: true }).then(() => queryClient.setQueryData(queryKey, loaded));
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // If it cannot be recorded the line comes back, which is the truth.
  const { mutate: recordHandedOver } = useMutation({
    mutationFn: (id: string) => requestJson(`/api/orders/${id}/tax-document/handed-over`, z.null(), { method: "POST" }),
    onError: () => setHandedOver(null),
  });

  const failure = unreadable && !hasDocument ? <Alert variant="destructive"><AlertDescription role="alert">{t("saleDocument.loadError")}{" "}
    <Button type="button" variant="link" size="inline" onClick={retry}>{t("saleDocument.retry")}</Button></AlertDescription></Alert> : null;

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
  return { send: button, line: failure ?? (text ? <p className="text-sm" data-testid="order-document-line">{text}</p> : null) };
}
