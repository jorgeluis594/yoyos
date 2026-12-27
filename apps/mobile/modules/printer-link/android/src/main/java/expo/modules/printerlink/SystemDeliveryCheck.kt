package expo.modules.printerlink

import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.Os
import android.system.OsConstants
import java.io.FileInputStream
import java.net.Socket

private object SendQueue {
  val available = runCatching { System.loadLibrary("yoyos_printer_link") }.isSuccess

  external fun unacknowledged(fd: Int): Int
}

/**
 * Lends a duplicate of the socket's descriptor. Before Android 10 `fromSocket` hands out the socket's own,
 * and closing it would close the connection.
 */
private fun <T> borrowDescriptor(socket: Socket, block: (ParcelFileDescriptor) -> T): T {
  val duplicate = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ParcelFileDescriptor.fromSocket(socket)
  else ParcelFileDescriptor.dup((socket.getInputStream() as FileInputStream).fd)
  return duplicate.use(block)
}

internal object SystemDeliveryCheck : DeliveryCheck {
  override fun limitUnacknowledged(socket: Socket, ms: Int): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return runCatching {
      borrowDescriptor(socket) {
        Os.setsockoptInt(it.fileDescriptor, OsConstants.IPPROTO_TCP, OsConstants.TCP_USER_TIMEOUT, ms)
      }
    }.isSuccess
  }

  override fun unacknowledged(socket: Socket): Int {
    if (!SendQueue.available) return -1
    return runCatching {
      borrowDescriptor(socket) { SendQueue.unacknowledged(it.fd) }
    }.getOrDefault(-1)
  }
}
