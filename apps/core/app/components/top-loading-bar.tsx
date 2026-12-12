import { useEffect, useState } from "react";
import { useNavigation } from "react-router";
import { useTranslation } from "react-i18next";

/** Below this wait a navigation feels instant, so the bar stays hidden to avoid a flicker. */
export const showDelayMs = 150;
/** Time the bar takes to fill and fade once the page is ready. */
export const finishMs = 400;

/** A thin bar at the top of every page while React Router loads the next one or submits a form. */
export function TopLoadingBar() {
  const busy = useNavigation().state !== "idle";
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  // Shown only after the delay, and kept for the finish animation once the page is ready.
  useEffect(() => {
    if (!busy && !visible) return;
    const timer = setTimeout(() => setVisible(busy), busy ? showDelayMs : finishMs);
    return () => clearTimeout(timer);
  }, [busy, visible]);

  if (!visible) return null;
  return <div className="top-loading-bar" data-state={busy ? "loading" : "done"} role="progressbar" aria-label={t("common.pageLoading")} />;
}
