package expo.modules.notificationreader

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

data class CapturedEntry(
  val id: String,
  val packageName: String,
  val title: String,
  val text: String,
  val postedAt: Long,
  val status: String,
)

/** App-private SQLite queue of captured notifications; the id is the primary key, so a duplicate is ignored. */
class CaptureQueue private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, "notification-reader.db", null, 1) {

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL(
      "CREATE TABLE captured (id TEXT PRIMARY KEY NOT NULL, package_name TEXT NOT NULL, title TEXT NOT NULL, " +
        "text TEXT NOT NULL, posted_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending')",
    )
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

  @Synchronized
  fun insert(entry: CapturedEntry): Boolean {
    val values = ContentValues().apply {
      put("id", entry.id)
      put("package_name", entry.packageName)
      put("title", entry.title)
      put("text", entry.text)
      put("posted_at", entry.postedAt)
      put("status", STATUS_PENDING)
    }
    return writableDatabase.insertWithOnConflict("captured", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
  }

  @Synchronized
  fun list(): List<CapturedEntry> {
    val result = mutableListOf<CapturedEntry>()
    readableDatabase.rawQuery(
      "SELECT id, package_name, title, text, posted_at, status FROM captured ORDER BY posted_at ASC, rowid ASC", null,
    ).use { cursor ->
      while (cursor.moveToNext()) {
        result.add(CapturedEntry(cursor.getString(0), cursor.getString(1), cursor.getString(2), cursor.getString(3), cursor.getLong(4), cursor.getString(5)))
      }
    }
    return result
  }

  @Synchronized
  fun remove(ids: List<String>) {
    for (id in ids) writableDatabase.delete("captured", "id = ?", arrayOf(id))
  }

  /** `kind` is "retryable" or "refused". */
  @Synchronized
  fun markFailed(ids: List<String>, kind: String) {
    val status = when (kind) {
      "retryable" -> STATUS_RETRYABLE
      "refused" -> STATUS_REFUSED
      else -> throw IllegalArgumentException("invalid failure kind")
    }
    val values = ContentValues().apply { put("status", status) }
    for (id in ids) writableDatabase.update("captured", values, "id = ?", arrayOf(id))
  }

  @Synchronized
  fun resetFailed() {
    val values = ContentValues().apply { put("status", STATUS_PENDING) }
    writableDatabase.update("captured", values, "status != ?", arrayOf(STATUS_PENDING))
  }

  @Synchronized
  fun clear() {
    writableDatabase.delete("captured", null, null)
  }

  /** Drops expired entries, then the oldest ones above [CapturePolicy.MAX_ENTRIES]. */
  @Synchronized
  fun trim(now: Long, maxAgeMs: Long) {
    val db = writableDatabase
    db.delete("captured", "posted_at < ?", arrayOf((now - maxAgeMs).toString()))
    db.execSQL(
      "DELETE FROM captured WHERE id NOT IN (SELECT id FROM captured ORDER BY posted_at DESC, rowid DESC LIMIT ${CapturePolicy.MAX_ENTRIES})",
    )
  }

  companion object {
    const val STATUS_PENDING = "pending"
    const val STATUS_RETRYABLE = "failed_retryable"
    const val STATUS_REFUSED = "refused"

    @Volatile private var instance: CaptureQueue? = null

    fun get(context: Context): CaptureQueue =
      instance ?: synchronized(this) { instance ?: CaptureQueue(context).also { instance = it } }
  }
}
