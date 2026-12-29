package expo.modules.printerlink

import java.io.IOException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/** One connection with a printer. The calls block; `close` may come from another thread and releases them. */
internal interface Link {
  fun connect(timeoutMs: Int)

  /** The bytes that arrived in time, none when the printer stayed silent. */
  fun exchange(bytes: ByteArray, replyTimeoutMs: Int): ByteArray

  fun write(bytes: ByteArray, timeoutMs: Int)

  /** Ends the sending and answers whether there is evidence that the printer received everything. */
  fun finish(timeoutMs: Int): Boolean

  fun close()
}

/** `started` is true once the bytes were handed to the system: part of them may have reached the printer. */
internal class WriteFailed(val started: Boolean, cause: Throwable? = null) : IOException("Write failed", cause)

/** Runs `block` and, at the limit, calls `release` so that a blocked call ends. */
internal fun <T> ScheduledExecutorService.within(timeoutMs: Int, release: () -> Unit, block: () -> T): T {
  val limit = schedule({ release() }, timeoutMs.toLong(), TimeUnit.MILLISECONDS)
  val result = try {
    block()
  } finally {
    limit.cancel(false)
  }
  if (limit.isDone && !limit.isCancelled) throw IOException("Timed out")
  return result
}

internal fun millisNow(): Long = System.nanoTime() / 1_000_000
