package expo.modules.printerlink

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class NetworkScanRecord : Record {
  @Field var port: Int = 0
  @Field var skipHosts: List<String> = emptyList()
  @Field var connectTimeoutMs: Int = 0
  @Field var timeoutMs: Int = 0
}

class BluetoothScanRecord : Record {
  @Field var durationMs: Int = 0
}

class TargetRecord : Record {
  @Field var kind: String = ""
  @Field var host: String = ""
  @Field var port: Int = 0
  @Field var address: String = ""
}

/** Moves bytes to a printer. Every reply follows `modules/printer-link/index.ts`; nothing is logged. */
class PrinterLinkModule : Module() {
  private val links = ConcurrentHashMap<String, Link>()
  private val workers = Executors.newCachedThreadPool()
  private val timer = Executors.newSingleThreadScheduledExecutor()

  override fun definition() = ModuleDefinition {
    Name("PrinterLink")

    AsyncFunction("scanNetwork") { input: NetworkScanRecord, promise: Promise ->
      workers.execute { promise.resolve(scanNetwork(input)) }
    }
    AsyncFunction("scanBluetooth") { input: BluetoothScanRecord, promise: Promise ->
      workers.execute { promise.resolve(scanBluetooth(input.durationMs)) }
    }
    AsyncFunction("open") { id: String, target: TargetRecord, timeoutMs: Int, promise: Promise ->
      open(id, target, timeoutMs, promise)
    }
    AsyncFunction("exchange") { id: String, bytes: ByteArray, replyTimeoutMs: Int, promise: Promise ->
      use(id, promise) { ok(it.exchange(bytes, replyTimeoutMs)) }
    }
    AsyncFunction("write") { id: String, bytes: ByteArray, timeoutMs: Int, promise: Promise ->
      write(id, bytes, timeoutMs, promise)
    }
    AsyncFunction("finish") { id: String, timeoutMs: Int, promise: Promise ->
      use(id, promise) { ok(mapOf("delivered" to it.finish(timeoutMs))) }
    }
    AsyncFunction("close") { id: String ->
      links.remove(id)?.close()
      ok()
    }

    OnDestroy {
      links.values.forEach { it.close() }
      links.clear()
      workers.shutdown()
      timer.shutdown()
    }
  }

  /** The link is stored before connecting, so that `close` cancels an `open` in progress. */
  private fun open(id: String, target: TargetRecord, timeoutMs: Int, promise: Promise) {
    links.remove(id)?.close()
    val link = try {
      newLink(target)
    } catch (_: SecurityException) {
      return promise.resolve(error("PERMISSION_DENIED"))
    } catch (_: Exception) {
      return promise.resolve(error("CONNECT_FAILED"))
    }
    links[id] = link
    workers.execute {
      val code = try {
        link.connect(timeoutMs)
        null
      } catch (_: SecurityException) {
        "PERMISSION_DENIED"
      } catch (_: Exception) {
        "CONNECT_FAILED"
      }
      if (code == null && links[id] === link) return@execute promise.resolve(ok())
      links.remove(id, link)
      link.close()
      promise.resolve(error(code ?: "CONNECT_FAILED"))
    }
  }

  @SuppressLint("MissingPermission")
  private fun newLink(target: TargetRecord): Link {
    val context = context()
    if (target.kind == "network") {
      // Without Wi-Fi the phone may still reach the printer, as through its own hotspot.
      val socket = findLocalNetwork(context)?.newSocket() ?: Socket()
      return NetworkLink(socket, InetSocketAddress(target.host, target.port), SystemDeliveryCheck, timer)
    }
    if (!granted(context, Manifest.permission.BLUETOOTH_CONNECT)) throw SecurityException()
    val adapter = checkNotNull(bluetooth(context))
    // A search in progress slows the connection; stopping one needs another permission.
    runCatching { adapter.cancelDiscovery() }
    return BluetoothLink(adapter.getRemoteDevice(target.address), timer)
  }

  /** Runs a call on an open connection; any failure means the connection is lost. */
  private fun use(id: String, promise: Promise, call: (Link) -> Map<String, Any>) {
    val link = links[id] ?: return promise.resolve(error("CONNECTION_LOST"))
    workers.execute {
      promise.resolve(try { call(link) } catch (_: Exception) { error("CONNECTION_LOST") })
    }
  }

  private fun write(id: String, bytes: ByteArray, timeoutMs: Int, promise: Promise) {
    val link = links[id] ?: return promise.resolve(writeError(started = false))
    workers.execute {
      promise.resolve(try {
        link.write(bytes, timeoutMs)
        ok()
      } catch (failure: WriteFailed) {
        writeError(failure.started)
      } catch (_: Exception) {
        writeError(started = true)
      })
    }
  }

  private fun scanNetwork(input: NetworkScanRecord): Map<String, Any> = try {
    val network = findLocalNetwork(context())
    if (network == null) {
      error("NO_LOCAL_NETWORK")
    } else {
      val skipped = input.skipHosts.toSet()
      val hosts = subnetHosts(network.address, network.prefixLength).filterNot { it in skipped }
      val found = scanHosts(hosts, input.port, input.connectTimeoutMs, input.timeoutMs, network::newSocket)
      ok(found.map { mapOf("host" to it) })
    }
  } catch (_: Exception) {
    error("SCAN_FAILED")
  }

  private fun scanBluetooth(durationMs: Int): Map<String, Any> = try {
    val context = context()
    val adapter = bluetooth(context)
    when {
      adapter == null -> error("UNAVAILABLE")
      !granted(context, Manifest.permission.BLUETOOTH_CONNECT) ||
        (durationMs > 0 && !granted(context, Manifest.permission.BLUETOOTH_SCAN)) -> error("PERMISSION_DENIED")
      !adapter.isEnabled -> error("BLUETOOTH_OFF")
      else -> ok(searchBluetooth(context, adapter, durationMs))
    }
  } catch (_: SecurityException) {
    error("PERMISSION_DENIED")
  } catch (_: Exception) {
    error("SCAN_FAILED")
  }

  private fun context(): Context = checkNotNull(appContext.reactContext) { "App context unavailable" }

  private fun bluetooth(context: Context): BluetoothAdapter? =
    context.getSystemService(BluetoothManager::class.java)?.adapter

  /** The Bluetooth permissions of Android 12; earlier versions grant theirs on install. */
  private fun granted(context: Context, permission: String): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

  private fun ok(): Map<String, Any> = mapOf("status" to "ok")

  private fun ok(data: Any): Map<String, Any> = mapOf("status" to "ok", "data" to data)

  private fun error(code: String): Map<String, Any> = mapOf("status" to "error", "code" to code)

  private fun writeError(started: Boolean): Map<String, Any> =
    mapOf("status" to "error", "code" to "CONNECTION_LOST", "started" to started)
}
