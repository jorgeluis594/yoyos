package expo.modules.printerlink

import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.Os
import android.system.OsConstants
import java.net.Socket

private object SendQueue {
  val available = runCatching { System.loadLibrary("yoyos_printer_link") }.isSuccess

  external fun unacknowledged(fd: Int): Int
}

internal object SystemDeliveryCheck : DeliveryCheck {
  override fun limitUnacknowledged(socket: Socket, ms: Int): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return runCatching {
      ParcelFileDescriptor.fromSocket(socket).use {
        Os.setsockoptInt(it.fileDescriptor, OsConstants.IPPROTO_TCP, OsConstants.TCP_USER_TIMEOUT, ms)
      }
    }.isSuccess
  }

  override fun unacknowledged(socket: Socket): Int {
    if (!SendQueue.available) return -1
    return runCatching {
      ParcelFileDescriptor.fromSocket(socket).use { SendQueue.unacknowledged(it.fd) }
    }.getOrDefault(-1)
  }
}
