import { Outlet, useRouteError } from "react-router";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

export default function PrivateSection() {
  return <Outlet />;
}

/** Inside the private layout, so the menu stays. Any other error keeps going up. */
export function ErrorBoundary() {
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (!refusal) throw error;
  return <SectionRefused reason={refusal} />;
}
