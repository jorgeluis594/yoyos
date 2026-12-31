package expo.modules.whatsapp

/**
 * Ends the WhatsApp connection a moment after the app leaves the screen and takes it back when it returns.
 *
 * Without this, the payment reader can keep the process alive with a half-dead socket, and reopening the app
 * would wait for its timeout before receiving. The grace covers a quick app switch, the photo picker and a
 * reply on its way out, and ends before Android freezes a cached process (about 10 s).
 *
 * `after` runs the work on one serial queue and returns its cancellation, so a suspension already running
 * finishes before the resume that follows it.
 */
internal class ScreenConnection(
  private val after: (delayMs: Long, work: () -> Unit) -> (() -> Unit),
  private val suspend: () -> Unit,
  private val resume: () -> Unit,
) {
  private var visible = false
  private var cancelSuspension: (() -> Unit)? = null

  @Synchronized fun shown() {
    visible = true
    cancelSuspension?.invoke()
    cancelSuspension = null
    after(0, resume)
  }

  @Synchronized fun hidden() {
    visible = false
    scheduleSuspension()
  }

  /** A connection requested with the app out of the screen is not kept either. */
  @Synchronized fun connected() {
    if (!visible) scheduleSuspension()
  }

  private fun scheduleSuspension() {
    cancelSuspension?.invoke()
    cancelSuspension = after(GRACE_MS, suspend)
  }

  companion object { const val GRACE_MS = 5_000L }
}
