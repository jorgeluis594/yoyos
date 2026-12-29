package expo.modules.printerlink

import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ScheduledExecutorService

/** The serial port profile, the one label printers offer over classic Bluetooth. */
private val SERIAL_PORT = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
private const val POLL_MS = 20L
private const val REPLY_GAP_MS = 50L
private const val MAX_REPLY_BYTES = 4_096
private const val FINISH_WAIT_MS = 1_000

/** Creating it needs the `BLUETOOTH_CONNECT` permission; so does every call. */
internal class BluetoothLink(device: BluetoothDevice, private val timer: ScheduledExecutorService) : Link {
  private val socket: BluetoothSocket = device.createRfcommSocketToServiceRecord(SERIAL_PORT)
  @Volatile private var connected = false

  override fun connect(timeoutMs: Int) {
    timer.within(timeoutMs, ::close) { socket.connect() }
    connected = true
  }

  // A Bluetooth socket has no read timeout: the reply is polled.
  override fun exchange(bytes: ByteArray, replyTimeoutMs: Int): ByteArray {
    val deadline = millisNow() + replyTimeoutMs
    val input = socket.inputStream
    while (input.available() > 0) input.read(ByteArray(input.available()))
    timer.within(replyTimeoutMs, ::close) {
      socket.outputStream.write(bytes)
      socket.outputStream.flush()
    }
    val reply = ByteArrayOutputStream()
    var until = deadline
    while (millisNow() < until && reply.size() < MAX_REPLY_BYTES) {
      val waiting = input.available()
      if (waiting > 0) {
        val chunk = ByteArray(minOf(waiting, MAX_REPLY_BYTES))
        val read = input.read(chunk)
        if (read < 0) break
        reply.write(chunk, 0, read)
        until = minOf(deadline, millisNow() + REPLY_GAP_MS)
      } else {
        Thread.sleep(POLL_MS)
      }
    }
    return reply.toByteArray()
  }

  override fun write(bytes: ByteArray, timeoutMs: Int) {
    if (!connected) throw WriteFailed(started = false)
    try {
      timer.within(timeoutMs, ::close) {
        socket.outputStream.write(bytes)
        socket.outputStream.flush()
      }
    } catch (error: IOException) {
      close()
      throw WriteFailed(started = true, cause = error)
    }
  }

  // The end of a Bluetooth write only proves that the phone accepted the bytes.
  override fun finish(timeoutMs: Int): Boolean {
    if (!connected) throw IOException("Not connected")
    // Closing right away could drop the end of the label, still on its way out of the phone.
    Thread.sleep(minOf(FINISH_WAIT_MS, timeoutMs).toLong())
    close()
    return false
  }

  override fun close() {
    connected = false
    runCatching { socket.close() }
  }
}
