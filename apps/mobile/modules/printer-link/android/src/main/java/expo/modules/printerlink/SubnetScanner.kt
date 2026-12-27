package expo.modules.printerlink

import java.net.InetSocketAddress
import java.net.Socket
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private const val CONCURRENT_CONNECTIONS = 48

/** The other addresses of the subnet of `address`, at most those of its /24. */
internal fun subnetHosts(address: String, prefixLength: Int): List<String> {
  val own = address.split('.').fold(0L) { value, part -> value * 256 + part.toLong() }
  val hostBits = 32 - prefixLength.coerceIn(24, 32)
  val network = (own shr hostBits) shl hostBits
  val broadcast = network + (1L shl hostBits) - 1
  return (network + 1 until broadcast).filter { it != own }.map { host ->
    listOf(24, 16, 8, 0).joinToString(".") { shift -> ((host shr shift) and 255).toString() }
  }
}

/** Hosts that accept a connection on `port`. It only opens and closes: no byte is sent to any device. */
internal fun scanHosts(
  hosts: List<String>,
  port: Int,
  connectTimeoutMs: Int,
  timeoutMs: Int,
  newSocket: () -> Socket,
): List<String> {
  if (hosts.isEmpty()) return emptyList()
  val found = Collections.synchronizedSet(mutableSetOf<String>())
  val open = Collections.synchronizedSet(mutableSetOf<Socket>())
  val pool = Executors.newFixedThreadPool(minOf(CONCURRENT_CONNECTIONS, hosts.size))
  try {
    val probes = hosts.map { host ->
      Callable<Unit> {
        newSocket().use { socket ->
          open.add(socket)
          try {
            socket.connect(InetSocketAddress(host, port), connectTimeoutMs)
            found.add(host)
          } catch (_: Exception) {
            // Nothing listens there.
          } finally {
            open.remove(socket)
          }
        }
      }
    }
    // A probe fails only when it cannot get a socket: that is a failed search, not an empty one.
    pool.invokeAll(probes, timeoutMs.toLong(), TimeUnit.MILLISECONDS).filterNot { it.isCancelled }.forEach { it.get() }
  } finally {
    pool.shutdownNow()
    synchronized(open) { open.toList() }.forEach { runCatching { it.close() } }
  }
  return synchronized(found) { hosts.filter { it in found } }
}
