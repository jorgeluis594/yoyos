package expo.modules.printerlink

import java.util.concurrent.CompletableFuture
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit

/** Waits for the end of one search. An end that arrives before its start belongs to an earlier search. */
internal class SearchWait {
  private val finished = CountDownLatch(1)
  @Volatile private var started = false

  fun onStarted() {
    started = true
  }

  fun onFinished() {
    if (started) finished.countDown()
  }

  fun await(timeoutMs: Long): Boolean = finished.await(timeoutMs, TimeUnit.MILLISECONDS)
}

/** Callers that arrive while a run is in progress wait for it and get its result, or its failure. */
internal class SharedRun<T> {
  private var current: CompletableFuture<T>? = null

  fun run(block: () -> T): T {
    val (future, first) = synchronized(this) {
      current?.let { it to false } ?: (CompletableFuture<T>().also { current = it } to true)
    }
    if (first) {
      val result = runCatching(block)
      synchronized(this) { current = null }
      result.fold({ future.complete(it) }, { future.completeExceptionally(it) })
    }
    try {
      return future.get()
    } catch (error: ExecutionException) {
      // The cause as it was thrown: a `SecurityException` must still be recognized.
      throw error.cause ?: error
    }
  }
}
