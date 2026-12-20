package expo.modules.whatsapp

import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File

internal enum class StoreFormat { CURRENT, LEGACY, UNKNOWN }

/** A sealed row: nonce and ciphertext (with its tag) under the data key; the table's order column stays in clear. */
internal class SealedRow(val nonce: ByteArray, val ciphertext: ByteArray)

internal class InboxRow(val sequence: Long, val row: SealedRow)

internal class CaptureRow(val captureId: String, val accountId: String, val row: SealedRow)

internal class CaptureInsertion(val captureId: String, val accountId: String, val payload: ByteArray)

/** What the database needs to seal rows inside the inserting transaction (their AAD holds the assigned sequence). */
internal interface RowSealer {
  fun inbox(sequence: Long, payload: ByteArray): SealedRow
  fun capture(captureId: String, payload: ByteArray): SealedRow
}

internal class StoredState(
  val storeId: String,
  val revision: String,
  val control: ByteArray,
  val session: ByteArray?,
  val wrappedDataKey: ByteArray,
)

/** One publication: everything in it commits in a single SQLite transaction or not at all. */
internal class StateChange(
  val revision: String,
  val control: ByteArray,
  val sessionChanged: Boolean,
  val session: ByteArray?,
  val captureDeletes: List<String> = emptyList(),
  val inboxInserts: List<ByteArray> = emptyList(),
  val captureInserts: List<CaptureInsertion> = emptyList(),
)

/**
 * SQLite rows of the native state (schema v2). Rollback journal with synchronous=FULL: a returned commit is durable.
 * The inbox is a dumb indexed table: reads and deletes touch only the rows they name, never the whole table.
 */
internal class StateDatabase(file: File) : Closeable {
  private val db = open(file, SQLiteDatabase.OPEN_READWRITE)

  /** Reads `meta` and `session` only: no inbox or capture row is touched at open. */
  fun read(sessionLimit: Long): StoredState {
    val row = db.rawQuery("SELECT store_id, revision FROM meta WHERE id = 1", null).use {
      if (!it.moveToFirst()) throw StateFailure("SESSION_STATE_INVALID")
      it.getString(0) to it.getString(1)
    }
    val control = large("meta", "control", "id = 1", emptyArray(), 4096) ?: throw StateFailure("SESSION_STATE_INVALID")
    val wrapped = large("meta", "data_key", "id = 1", emptyArray(), 256) ?: throw StateFailure("SESSION_STATE_INVALID")
    val session = large("session", "value", "id = 1", emptyArray(), sessionLimit)
    return StoredState(row.first, row.second, control, session, wrapped)
  }

  fun inboxBytes(): Long = db.rawQuery("SELECT inbox_bytes FROM meta WHERE id = 1", null).use {
    if (!it.moveToFirst()) throw StateFailure("SESSION_STATE_INVALID")
    it.getLong(0)
  }

  /** Returns `inbox_bytes` after the commit. */
  fun write(change: StateChange, sealer: RowSealer, beforeCommit: () -> Unit): Long {
    var bytes = 0L
    db.beginTransaction()
    try {
      db.execSQL("UPDATE meta SET revision = ?, control = ? WHERE id = 1", arrayOf(change.revision, change.control))
      if (change.sessionChanged) {
        db.execSQL("DELETE FROM session")
        change.session?.let { db.execSQL("INSERT INTO session (id, value) VALUES (1, ?)", arrayOf(it)) }
      }
      for (id in change.captureDeletes) db.execSQL("DELETE FROM history_capture WHERE capture_id = ?", arrayOf(id))
      if (change.inboxInserts.isNotEmpty() || change.captureInserts.isNotEmpty()) {
        var next = db.rawQuery("SELECT next_sequence FROM meta WHERE id = 1", null).use { it.moveToFirst(); it.getLong(0) }
        var added = 0L
        for (payload in change.inboxInserts) {
          val sealed = sealer.inbox(next, payload)
          val size = payload.size + SEAL_OVERHEAD
          db.execSQL("INSERT INTO inbox (sequence, size, nonce, ciphertext) VALUES (?, ?, ?, ?)", arrayOf(next, size, sealed.nonce, sealed.ciphertext))
          added += size
          next++
        }
        for (capture in change.captureInserts) {
          val sealed = sealer.capture(capture.captureId, capture.payload)
          db.execSQL(
            "INSERT INTO history_capture (capture_id, sequence, account_id, nonce, ciphertext) VALUES (?, ?, ?, ?, ?)",
            arrayOf(capture.captureId, next, capture.accountId, sealed.nonce, sealed.ciphertext),
          )
          next++
        }
        db.execSQL("UPDATE meta SET next_sequence = ?, inbox_bytes = inbox_bytes + ? WHERE id = 1", arrayOf(next, added))
      }
      beforeCommit()
      bytes = inboxBytes()
      db.setTransactionSuccessful()
    } finally { db.endTransaction() }
    return bytes
  }

  /**
   * The oldest [limit] rows by sequence, ciphertext included: the caller opens them. A cursor window holds about 2 MB,
   * so a row larger than [INLINE_LIMIT] is read in slices apart from the batch query.
   */
  fun readInbox(limit: Int, rowLimit: Long): List<InboxRow> {
    class Head(val sequence: Long, val nonce: ByteArray, val inline: ByteArray?)
    val heads = db.rawQuery(
      "SELECT sequence, nonce, CASE WHEN size <= $INLINE_LIMIT THEN ciphertext END FROM inbox ORDER BY sequence LIMIT ?", arrayOf(limit.toString()),
    ).use { cursor ->
      val list = ArrayList<Head>(limit)
      while (cursor.moveToNext()) list.add(Head(cursor.getLong(0), cursor.getBlob(1), if (cursor.isNull(2)) null else cursor.getBlob(2)))
      list
    }
    return heads.map { head ->
      val ciphertext = head.inline ?: large("inbox", "ciphertext", "sequence = ?", arrayOf(head.sequence.toString()), rowLimit)
        ?: throw StateFailure("SESSION_STATE_INVALID")
      InboxRow(head.sequence, SealedRow(head.nonce, ciphertext))
    }
  }

  /** Deletes the rows in one transaction and subtracts their sizes; absent sequences are ignored. Returns `inbox_bytes`. */
  fun deleteInbox(sequences: List<Long>): Long {
    val marks = sequences.joinToString(",") { "?" }
    val args = sequences.map { it.toString() }.toTypedArray()
    var bytes = 0L
    db.beginTransaction()
    try {
      val freed = db.rawQuery("SELECT COALESCE(SUM(size), 0) FROM inbox WHERE sequence IN ($marks)", args).use { it.moveToFirst(); it.getLong(0) }
      db.execSQL("DELETE FROM inbox WHERE sequence IN ($marks)", sequences.toTypedArray())
      if (freed > 0) db.execSQL("UPDATE meta SET inbox_bytes = inbox_bytes - ? WHERE id = 1", arrayOf(freed))
      bytes = inboxBytes()
      db.setTransactionSuccessful()
    } finally { db.endTransaction() }
    return bytes
  }

  fun readCaptures(limit: Int, rowLimit: Long): List<CaptureRow> {
    val heads = db.rawQuery("SELECT capture_id, account_id, nonce FROM history_capture ORDER BY sequence LIMIT ?", arrayOf(limit.toString())).use { cursor ->
      val list = ArrayList<Triple<String, String, ByteArray>>()
      while (cursor.moveToNext()) list.add(Triple(cursor.getString(0), cursor.getString(1), cursor.getBlob(2)))
      list
    }
    return heads.map { (id, account, nonce) ->
      val ciphertext = large("history_capture", "ciphertext", "capture_id = ?", arrayOf(id), rowLimit) ?: throw StateFailure("SESSION_STATE_INVALID")
      CaptureRow(id, account, SealedRow(nonce, ciphertext))
    }
  }

  override fun close() = db.close()

  // Android's CursorWindow holds about 2 MB, so values that can be larger are read in slices.
  private fun large(table: String, column: String, where: String, args: Array<String>, limit: Long): ByteArray? {
    val length = db.rawQuery("SELECT length($column) FROM $table WHERE $where", args).use {
      if (!it.moveToFirst()) return null
      it.getLong(0)
    }
    if (length > limit) throw StateFailure("SESSION_STATE_INVALID")
    val output = ByteArrayOutputStream(length.toInt())
    var offset = 1L
    while (offset <= length) {
      db.rawQuery("SELECT substr($column, ?, ?) FROM $table WHERE $where", arrayOf(offset.toString(), CHUNK.toString(), *args)).use {
        if (!it.moveToFirst()) throw StateFailure("SESSION_STATE_INVALID")
        output.write(it.getBlob(0))
      }
      offset += CHUNK
    }
    if (output.size().toLong() != length) throw StateFailure("SESSION_STATE_INVALID")
    return output.toByteArray()
  }

  companion object {
    const val VERSION = 2
    /** AES-GCM nonce (12) plus tag (16): `size` of a row is its payload bytes plus this, like Go's `EntrySize`. */
    const val SEAL_OVERHEAD = 28
    private const val CHUNK = 512 * 1024
    private const val INLINE_LIMIT = 256 * 1024
    // The default handler deletes a corrupt database; a corrupt store must fail, never become empty.
    private val KEEP_CORRUPT = DatabaseErrorHandler { }
    private val SCHEMA = listOf(
      "CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 1), store_id TEXT NOT NULL, revision TEXT NOT NULL, control BLOB NOT NULL, " +
        "inbox_bytes INTEGER NOT NULL DEFAULT 0, next_sequence INTEGER NOT NULL DEFAULT 1, data_key BLOB)",
      "CREATE TABLE session (id INTEGER PRIMARY KEY CHECK (id = 1), value BLOB NOT NULL)",
      "CREATE TABLE inbox (sequence INTEGER PRIMARY KEY, size INTEGER NOT NULL CHECK (size > 0), nonce BLOB NOT NULL, ciphertext BLOB NOT NULL)",
      "CREATE TABLE history_capture (capture_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, account_id TEXT NOT NULL, " +
        "nonce BLOB NOT NULL, ciphertext BLOB NOT NULL)",
      "PRAGMA user_version = $VERSION",
    )

    private fun open(file: File, flags: Int): SQLiteDatabase =
      SQLiteDatabase.openDatabase(file.path, null, flags, KEEP_CORRUPT).apply {
        disableWriteAheadLogging() // also turns off Android's compatibility WAL
        // Atomic commits need a rollback journal on disk; refuse MEMORY or OFF, whatever the platform default.
        val mode = rawQuery("PRAGMA journal_mode = TRUNCATE", null).use { it.moveToFirst(); it.getString(0) }
        if (!mode.equals("truncate", ignoreCase = true)) throw StateFailure("STORAGE_FAILED")
        execSQL("PRAGMA synchronous = FULL")
        rawQuery("PRAGMA secure_delete = ON", null).use { it.moveToFirst() }
      }

    /**
     * The format of the store at [file]. LEGACY is the first format (no user_version, a `pending` table): it is
     * discarded and the seller links again by QR. Anything else that is not the current version is UNKNOWN and
     * never discarded. An unreadable file throws.
     *
     * The file is opened read-write like every other open: after a crash a hot rollback journal may be waiting, and only a
     * read-write connection can roll it back (a read-only one fails with SQLITE_READONLY_ROLLBACK, which would leave the
     * store unopenable for good). SQLite rolls it back on the first statement, before the format is read.
     */
    fun format(file: File): StoreFormat {
      val db = open(file, SQLiteDatabase.OPEN_READWRITE)
      return db.use { database ->
        val version = database.rawQuery("PRAGMA user_version", null).use { it.moveToFirst(); it.getInt(0) }
        val legacy = database.rawQuery("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pending'", null).use { it.moveToFirst() }
        when {
          version == VERSION -> StoreFormat.CURRENT
          version == 0 && legacy -> StoreFormat.LEGACY
          else -> StoreFormat.UNKNOWN
        }
      }
    }

    /** Creates a complete database at [file] (a temporary path the caller renames into place). */
    fun create(file: File, storeId: String, control: ByteArray, wrappedDataKey: ByteArray) {
      open(file, SQLiteDatabase.OPEN_READWRITE or SQLiteDatabase.CREATE_IF_NECESSARY).use { db ->
        db.beginTransaction()
        try {
          SCHEMA.forEach(db::execSQL)
          db.execSQL(
            "INSERT INTO meta (id, store_id, revision, control, data_key) VALUES (1, ?, '0', ?, ?)",
            arrayOf(storeId, control, wrappedDataKey),
          )
          db.setTransactionSuccessful()
        } finally { db.endTransaction() }
      }
    }
  }
}
