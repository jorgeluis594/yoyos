package expo.modules.whatsapp

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Builders for the protocol requests Go sends to the native store (contract version 2). */
internal object StateStoreTestSupport {
  const val GENERATION = "generation"

  /** Go's first-link request: a device record for 123@lid under [generation]. */
  fun freshSessionRequest(generation: String): String {
    fun b64(bytes: ByteArray) = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
    val account = byteArrayOf(10, 2, 8, 1, 18, 32) + ByteArray(32) { 1 } +
      byteArrayOf(26, 64) + ByteArray(64) { 1 } + byteArrayOf(34, 64) + ByteArray(64) { 1 }
    val device = JSONObject().put("version", 1)
      .put("noisePrivateKey", b64(ByteArray(32) { 1 })).put("identityPrivateKey", b64(ByteArray(32) { 2 }))
      .put("signedPreKeyPrivate", b64(ByteArray(32) { 3 })).put("signedPreKeyId", 7)
      .put("signedPreKeySignature", b64(ByteArray(64) { 4 })).put("registrationId", 9)
      .put("advSecretKey", b64(ByteArray(32) { 1 })).put("id", "123:2@s.whatsapp.net")
      .put("lid", "123:2@lid").put("account", b64(account)).put("platform", "")
      .put("businessName", "").put("pushName", "").put("facebookUuid", "")
      .put("lidMigrationTimestamp", 0).put("companionMetaNonce", "")
    return JSONObject().put("contractVersion", 1).put("generationId", generation)
      .put("accountId", "123@lid").put("device", JSONObject().put("recordType", "device")
        .put("recordKey", "W10").put("valueBase64", b64(device.toString().toByteArray()))).toString()
  }

  /** A writer with a session and a registered generation, ready for Go's protocol callbacks. */
  fun protocolWriter(makeStore: () -> NativeStateStore): NativeStateStore {
    val writer = makeStore()
    writer.open()
    writer.registerFreshGeneration(GENERATION)
    check(JSONObject(writer.beginFreshProtocolSession(freshSessionRequest(GENERATION))).getBoolean("success"))
    return writer
  }

  fun prekeyStateChange(): JSONObject {
    val value = android.util.Base64.encodeToString("{\"version\":1,\"nextId\":1,\"uploadedThrough\":0}".toByteArray(), android.util.Base64.NO_WRAP)
    return JSONObject().put("operation", "put").put("recordType", "prekey-state").put("recordKey", "W10").put("valueBase64", value)
  }

  fun captureId(letter: String) = "wa-capture:v1:" + letter.repeat(32)

  fun applyRequest(
    expectedSessionRevision: String,
    inbox: List<String> = emptyList(),
    captures: Map<String, String> = emptyMap(),
    captureDeletes: List<String> = emptyList(),
    changes: List<JSONObject> = emptyList(),
    generation: String = GENERATION,
  ): String = JSONObject().put("contractVersion", 2).put("generationId", generation).put("accountId", "123@lid")
    .put("expectedSessionRevision", expectedSessionRevision)
    .put("protocolChanges", JSONArray(changes))
    .put("inboxInserts", JSONArray(inbox.map { JSONObject().put("payload", it) }))
    .put("captureInserts", JSONArray(captures.map { JSONObject().put("captureId", it.key).put("accountId", "123@lid").put("payload", it.value) }))
    .put("captureDeletes", JSONArray(captureDeletes)).toString()

  fun succeeded(response: String): JSONObject = JSONObject(response).also { check(it.getBoolean("success")) { response } }

  /** Rows read straight from the file, the way an observer outside the store sees them. */
  fun inboxSizes(file: File): List<Long> = withDatabase(file) { db ->
    db.rawQuery("SELECT size FROM inbox ORDER BY sequence", null).use { c -> generateSequence { if (c.moveToNext()) c.getLong(0) else null }.toList() }
  }

  fun scalar(file: File, query: String): Long = withDatabase(file) { db -> db.rawQuery(query, null).use { it.moveToFirst(); it.getLong(0) } }

  fun <T> withDatabase(file: File, use: (android.database.sqlite.SQLiteDatabase) -> T): T =
    android.database.sqlite.SQLiteDatabase.openDatabase(file.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READWRITE,
      android.database.DatabaseErrorHandler { }).apply { disableWriteAheadLogging() }.use(use)
}
