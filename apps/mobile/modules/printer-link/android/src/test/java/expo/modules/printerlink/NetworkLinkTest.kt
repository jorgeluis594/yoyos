package expo.modules.printerlink

import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeDelivery(var limited: Boolean = true, var pending: Int = 0) : DeliveryCheck {
  override fun limitUnacknowledged(socket: Socket, ms: Int) = limited
  override fun unacknowledged(socket: Socket) = pending
}

private val label = ByteArray(120_000) { (it % 251).toByte() }

class NetworkLinkTest {
  private val timer = Executors.newSingleThreadScheduledExecutor()
  private val server = ServerSocket().apply {
    // A small window, so that a label does not fit in the buffers of a server that stops reading.
    receiveBufferSize = 4_096
    bind(InetSocketAddress("127.0.0.1", 0))
  }
  private val delivery = FakeDelivery()
  private val opened = mutableListOf<Socket>()

  @After fun close() {
    opened.forEach { it.close() }
    server.close()
    timer.shutdownNow()
  }

  private fun connect(): Pair<NetworkLink, Socket> {
    val socket = Socket().also { opened.add(it) }
    val link = NetworkLink(socket, InetSocketAddress("127.0.0.1", server.localPort), delivery, timer)
    link.connect(1_000)
    return link to server.accept().also { opened.add(it) }
  }

  private fun <T> background(block: () -> T): CompletableFuture<T> = CompletableFuture.supplyAsync { block() }

  private fun <T> CompletableFuture<T>.await(): T = get(10, TimeUnit.SECONDS)

  @Test fun exchangesWritesEveryByteAndConfirmsThatAPrinterThatClosesReceivedThem() {
    val (link, printer) = connect()
    val received = background {
      val input = printer.getInputStream()
      val question = input.readNBytes(3)
      printer.getOutputStream().write(0)
      val job = input.readBytes()
      printer.close()
      question to job
    }
    assertArrayEquals(byteArrayOf(0), link.exchange(byteArrayOf(27, 33, 63), 1_000))
    link.write(label, 5_000)
    delivery.limited = false
    assertTrue(link.finish(2_000))
    assertArrayEquals(label, received.await().second)
  }

  @Test fun aSilentPrinterGivesAnEmptyReply() {
    val (link, _) = connect()
    assertEquals(0, link.exchange(byteArrayOf(1), 100).size)
  }

  @Test fun aPrinterThatClosedInsteadOfReplyingIsALostConnection() {
    val (link, printer) = connect()
    printer.shutdownOutput()
    assertThrows(IOException::class.java) { link.exchange(byteArrayOf(1), 1_000) }
  }

  @Test fun anOpenConnectionConfirmsOnlyWhenTheSystemHasNothingLeftToDeliver() {
    assertTrue(connect().first.finish(2_000))
    delivery.pending = 10
    assertFalse(connect().first.finish(700))
    delivery.pending = -1
    assertFalse(connect().first.finish(700))
  }

  @Test fun anOpenConnectionConfirmsNothingWhenTheSystemCannotLimitUnacknowledgedData() {
    delivery.limited = false
    assertFalse(connect().first.finish(700))
  }

  /** The printer closes its side once it has read the end of ours. */
  private fun closeAfterOurEnd(printer: Socket) = background {
    printer.getInputStream().readBytes()
    printer.close()
  }

  @Test fun aPrinterThatClosesWithDataStillOnItsWayConfirmsNothing() {
    delivery.pending = 10
    val (link, printer) = connect()
    closeAfterOurEnd(printer)
    assertFalse(link.finish(1_500))
  }

  @Test fun aPrinterThatClosesWithAnUnknownQueueConfirmsNothing() {
    delivery.pending = -1
    val (link, printer) = connect()
    closeAfterOurEnd(printer)
    assertFalse(link.finish(1_500))
  }

  @Test fun aPrinterThatClosedBeforeOurEndConfirmsNothing() {
    for (limited in listOf(true, false)) {
      delivery.limited = limited
      val (link, printer) = connect()
      printer.shutdownOutput()
      Thread.sleep(100)
      assertFalse(link.finish(1_500))
    }
  }

  @Test fun closingWhileWaitingForTheEvidenceNeverConfirms() {
    val (link, _) = connect()
    background {
      Thread.sleep(150)
      link.close()
    }
    assertFalse(runCatching { link.finish(2_000) }.getOrDefault(false))
  }

  @Test fun aPrinterThatClosesHalfwayFailsAStartedWrite() {
    val (link, printer) = connect()
    background {
      printer.getInputStream().readNBytes(label.size / 2)
      printer.setSoLinger(true, 0)
      printer.close()
    }
    val failure = assertThrows(WriteFailed::class.java) { link.write(ByteArray(4_000_000), 5_000) }
    assertTrue(failure.started)
  }

  @Test fun aWriteToAPrinterThatStopsReadingEndsAtItsLimit() {
    val (link, _) = connect()
    val before = millisNow()
    val failure = assertThrows(WriteFailed::class.java) { link.write(ByteArray(4_000_000), 500) }
    assertTrue(failure.started)
    assertTrue(millisNow() - before < 3_000)
  }

  @Test fun aClosedConnectionNeverStartsAWrite() {
    val (link, _) = connect()
    link.close()
    assertFalse(assertThrows(WriteFailed::class.java) { link.write(label, 500) }.started)
  }

  @Test fun connectingFailsWhenNothingListens() {
    val port = server.localPort
    server.close()
    val link = NetworkLink(Socket(), InetSocketAddress("127.0.0.1", port), delivery, timer)
    assertThrows(IOException::class.java) { link.connect(1_000) }
  }
}
