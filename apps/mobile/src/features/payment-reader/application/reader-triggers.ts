export type ReaderTriggerDependencies = Readonly<{
  drain: () => Promise<void>;
  /** Calls back each time the phone gets a connection; returns the unsubscribe. */
  onConnectivityRestored: (listener: () => void) => () => void;
  /** Calls back each time the app comes to the foreground; returns the unsubscribe. */
  onAppActive: (listener: () => void) => () => void;
}>;

/** Triggers of a drain while the app is alive, besides each capture: connectivity returning and the foreground. Returns the stop. */
export function startReaderTriggers(dependencies: ReaderTriggerDependencies): () => void {
  const run = () => { void dependencies.drain(); };
  const stops = [dependencies.onConnectivityRestored(run), dependencies.onAppActive(run)];
  return () => stops.forEach((stop) => stop());
}
