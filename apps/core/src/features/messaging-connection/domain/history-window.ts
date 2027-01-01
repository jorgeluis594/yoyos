const hourMs = 60 * 60 * 1000;

/**
 * The oldest history that enters: the hour before the connection covers the change from one way to the other; a business
 * that had accepted the history when it connected gets 30 days of it.
 */
export function historyWindowStart(connectedAt: Date, accepted: boolean): Date {
  return new Date(connectedAt.getTime() - (accepted ? 30 * 24 * hourMs : hourMs));
}
