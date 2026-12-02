import type { PublicationWeeksJson } from "./publication-weeks-json";

export type PublicationWeeksScreenProps = {
  weeks: Promise<PublicationWeeksJson>;
  onRetry: () => void;
  retrying: boolean;
};

// Body filled by the screen task; the props are final so the route can import it.
export function PublicationWeeksScreen(props: PublicationWeeksScreenProps) {
  void props;
  return null;
}
