/** Initial values, adjustable by environment. */
const seconds = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
};

/** How long a later message waits for an earlier photo that is still being brought. */
export const photoWaitMs = () => seconds("CHAT_PHOTO_WAIT_SECONDS", 120) * 1000;
/** How far apart the send times of the two copies of one message may be. */
export const copyWindowMs = () => seconds("CHAT_COPY_WINDOW_SECONDS", 60) * 1000;
