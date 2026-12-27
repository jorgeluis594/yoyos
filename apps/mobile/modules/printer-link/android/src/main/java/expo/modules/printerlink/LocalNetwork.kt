package expo.modules.printerlink

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.Socket

/** The Wi-Fi or Ethernet network, even without internet, so that mobile data never takes its traffic. */
internal class LocalNetwork(private val network: Network, val address: String, val prefixLength: Int) {
  /** Throws when the system refuses the network, as a blocking VPN or a dropped Wi-Fi does. */
  fun newSocket(): Socket {
    val socket = Socket()
    try {
      network.bindSocket(socket)
    } catch (error: Exception) {
      socket.close()
      throw error
    }
    return socket
  }
}

@Suppress("DEPRECATION") // `allNetworks`: there is no synchronous replacement.
internal fun findLocalNetwork(context: Context): LocalNetwork? {
  val manager = context.getSystemService(ConnectivityManager::class.java) ?: return null
  val active = manager.activeNetwork
  return manager.allNetworks.sortedBy { it != active }.firstNotNullOfOrNull { network ->
    val capabilities = manager.getNetworkCapabilities(network) ?: return@firstNotNullOfOrNull null
    val local = capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
    if (!local || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return@firstNotNullOfOrNull null
    manager.getLinkProperties(network)?.linkAddresses
      ?.firstOrNull { it.address is Inet4Address && it.address.isSiteLocalAddress }
      ?.let { LocalNetwork(network, it.address.hostAddress ?: return@let null, it.prefixLength) }
  }
}
