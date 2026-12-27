package expo.modules.printerlink

import java.io.IOException
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ExecutionException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test

class SubnetScannerTest {
  @Test fun coversAtMostTheOtherAddressesOfTheOwn24() {
    val hosts = subnetHosts("192.168.1.20", 16)
    assertEquals(253, hosts.size)
    assertEquals("192.168.1.1", hosts.first())
    assertEquals("192.168.1.254", hosts.last())
    assertFalse("192.168.1.20" in hosts)
    assertEquals(listOf("10.0.0.17", "10.0.0.19", "10.0.0.20", "10.0.0.21", "10.0.0.22"), subnetHosts("10.0.0.18", 29))
  }

  @Test fun findsWhatListensAndSendsItNothing() {
    ServerSocket(0).use { server ->
      val found = scanHosts(listOf("127.0.0.1"), server.localPort, 500, 2_000, ::Socket)
      assertEquals(listOf("127.0.0.1"), found)
      server.accept().use { assertEquals(-1, it.getInputStream().read()) }
    }
  }

  @Test fun failsWhenNoSocketCanBeMade() {
    assertThrows(ExecutionException::class.java) {
      scanHosts(listOf("127.0.0.1"), 9100, 500, 2_000) { throw IOException("Blocked") }
    }
  }

  @Test fun leavesOutWhatRefusesTheConnection() {
    val port = ServerSocket(0).use { it.localPort }
    assertEquals(emptyList<String>(), scanHosts(listOf("127.0.0.1"), port, 500, 2_000, ::Socket))
  }
}
