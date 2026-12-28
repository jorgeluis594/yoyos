package expo.modules.printerlink

import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BluetoothSearchTest {
  @Test fun ignoresAnEndThatArrivesBeforeTheStart() {
    val wait = SearchWait()
    wait.onFinished()
    assertFalse(wait.await(50))
  }

  @Test fun anEndAfterTheStartReleasesTheWait() {
    val wait = SearchWait()
    wait.onStarted()
    wait.onFinished()
    assertTrue(wait.await(50))
  }

  /** Two calls, the second one made while the first is running. */
  private fun overlapping(shared: SharedRun<String>, block: () -> String): List<Result<String>> {
    val running = CountDownLatch(1)
    val release = CountDownLatch(1)
    val first = CompletableFuture.supplyAsync {
      runCatching {
        shared.run {
          running.countDown()
          release.await()
          block()
        }
      }
    }
    assertTrue(running.await(5, TimeUnit.SECONDS))
    val second = CompletableFuture.supplyAsync { runCatching { shared.run(block) } }
    Thread.sleep(200)
    release.countDown()
    return listOf(first.get(5, TimeUnit.SECONDS), second.get(5, TimeUnit.SECONDS))
  }

  @Test fun overlappingCallsRunOnceAndShareTheResult() {
    val runs = AtomicInteger()
    val results = overlapping(SharedRun()) { "search ${runs.incrementAndGet()}" }
    assertEquals(listOf("search 1", "search 1"), results.map { it.getOrThrow() })
  }

  @Test fun aFailureReachesBothCallsWithItsCause() {
    val failure = SecurityException("denied")
    val results = overlapping(SharedRun()) { throw failure }
    results.forEach { assertSame(failure, it.exceptionOrNull()) }
  }

  @Test fun aLaterCallRunsAgain() {
    val shared = SharedRun<Int>()
    val runs = AtomicInteger()
    assertEquals(1, shared.run { runs.incrementAndGet() })
    assertEquals(2, shared.run { runs.incrementAndGet() })
  }
}
