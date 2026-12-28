package expo.modules.printerlink

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ScheduledExecutorService

/** What the system knows about the bytes on their way, apart so that the rules below run without a phone. */
internal interface DeliveryCheck {
  /** Makes the connection fail when data stays unacknowledged for `ms`. False when the system cannot. */
  fun limitUnacknowledged(socket: Socket, ms: Int): Boolean

  /** Bytes the printer has not acknowledged, or -1 when unknown. */
  fun unacknowledged(socket: Socket): Int
}

private const val UNACKNOWLEDGED_LIMIT_MS = 5_000
private const val POLL_MS = 100
/** How long an acknowledged connection is watched for a late error before it counts as delivered. */
private const val SETTLE_MS = 500
private const val REPLY_GAP_MS = 50
private const val MAX_REPLY_BYTES = 4_096
/** Small, so that a write returns only when the printer has taken most of the label. */
private const val SEND_BUFFER_BYTES = 16 * 1024

internal class NetworkLink(
  private val socket: Socket,
  private val address: InetSocketAddress,
  private val delivery: DeliveryCheck,
  private val timer: ScheduledExecutorService,
) : Link {
  override fun connect(timeoutMs: Int) {
    socket.sendBufferSize = SEND_BUFFER_BYTES
    socket.tcpNoDelay = true
    socket.connect(address, timeoutMs)
  }

  override fun exchange(bytes: ByteArray, replyTimeoutMs: Int): ByteArray {
    val deadline = millisNow() + replyTimeoutMs
    val input = socket.getInputStream()
    // What is already waiting answers an earlier question.
    while (input.available() > 0) input.read(ByteArray(input.available()))
    timer.within(replyTimeoutMs, ::abort) {
      socket.getOutputStream().write(bytes)
      socket.getOutputStream().flush()
    }
    val reply = ByteArrayOutputStream()
    val chunk = ByteArray(1_024)
    var wait = deadline - millisNow()
    while (wait > 0 && reply.size() < MAX_REPLY_BYTES) {
      socket.soTimeout = wait.toInt()
      val read = try {
        input.read(chunk)
      } catch (_: SocketTimeoutException) {
        break
      }
      if (read < 0) {
        if (reply.size() == 0) throw IOException("The printer closed the connection")
        break
      }
      reply.write(chunk, 0, read)
      wait = minOf(REPLY_GAP_MS.toLong(), deadline - millisNow())
    }
    return reply.toByteArray()
  }

  override fun write(bytes: ByteArray, timeoutMs: Int) {
    if (socket.isClosed || !socket.isConnected) throw WriteFailed(started = false)
    try {
      timer.within(timeoutMs, ::abort) {
        socket.getOutputStream().write(bytes)
        socket.getOutputStream().flush()
      }
    } catch (error: IOException) {
      abort()
      throw WriteFailed(started = true, cause = error)
    }
  }

  override fun finish(timeoutMs: Int): Boolean {
    val deadline = millisNow() + timeoutMs
    val input = socket.getInputStream()
    val discarded = ByteArray(1_024)
    // A printer that closed before our end of the sending says nothing about the last bytes.
    if (closedAlready(input, discarded, deadline)) return false
    // Without the limit (Android 7) a printer that keeps the connection open gives no evidence.
    val limited = delivery.limitUnacknowledged(socket, UNACKNOWLEDGED_LIMIT_MS)
    socket.shutdownOutput()
    var closedByPrinter = false
    var confirmedSince: Long? = null
    while (millisNow() < deadline) {
      if (socket.isClosed) throw IOException("Closed while waiting")
      if (closedByPrinter) {
        Thread.sleep(POLL_MS.toLong())
      } else {
        socket.soTimeout = minOf(POLL_MS.toLong(), maxOf(1L, deadline - millisNow())).toInt()
        try {
          closedByPrinter = input.read(discarded) < 0
        } catch (_: SocketTimeoutException) {
          // Silence: look at what is still on its way.
        }
      }
      // An unknown queue (-1) never confirms.
      val confirmed = (limited || closedByPrinter) && delivery.unacknowledged(socket) == 0
      confirmedSince = if (confirmed) confirmedSince ?: millisNow() else null
      if (confirmedSince != null && millisNow() - confirmedSince >= SETTLE_MS) return true
    }
    return false
  }

  /** Discards what is waiting and reports whether the printer had already ended its sending. */
  private fun closedAlready(input: InputStream, discarded: ByteArray, deadline: Long): Boolean {
    socket.soTimeout = 1
    while (millisNow() < deadline) {
      try {
        if (input.read(discarded) < 0) return true
      } catch (_: SocketTimeoutException) {
        return false
      }
    }
    return false
  }

  override fun close() {
    runCatching { socket.close() }
  }

  /** Closes dropping what is still queued, so that a label reported as lost does not print later. */
  private fun abort() {
    runCatching { socket.setSoLinger(true, 0) }
    close()
  }
}
