import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { Alert, AlertAction, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import type { ConnectResultCode } from "./social-connection-json";

const look = {
  connected: { variant: "success", Icon: CircleCheck },
  cancelled: { variant: "warning", Icon: TriangleAlert },
  permission_missing: { variant: "warning", Icon: TriangleAlert },
  expired: { variant: "warning", Icon: TriangleAlert },
  failed: { variant: "destructive", Icon: CircleAlert },
  start_failed: { variant: "destructive", Icon: CircleAlert },
} as const satisfies Record<ConnectResultCode, { variant: "success" | "warning" | "destructive"; Icon: typeof Info }>;

export type ConnectResultAlertProps = {
  result: ConnectResultCode;
  /** The connected account's name, read fresh with the page; `null` when the connection is no longer there. */
  displayName: string | null;
  onClose: () => void;
};

/**
 * The result of returning from the network, shown once between the subtitle and the connection block.
 * Its Alert announces it (a status, or an alert for the destructive ones); focus is not moved to it.
 */
export function ConnectResultAlert({ result, displayName, onClose }: ConnectResultAlertProps) {
  const { t } = useTranslation();
  const { variant, Icon } = look[result];
  const text = result === "connected"
    ? (displayName === null ? t("socialConnection.result.connectedNoName") : t("socialConnection.result.connected", { name: displayName }))
    : t(`socialConnection.result.${result}`);
  return (
    <Alert variant={variant} data-slot="connect-result">
      <Icon aria-hidden="true" />
      <AlertDescription>{text}</AlertDescription>
      <AlertAction>
        <Button type="button" variant="ghost" size="sm" className="min-h-touch" onClick={onClose}>{t("socialConnection.close")}</Button>
      </AlertAction>
    </Alert>
  );
}
