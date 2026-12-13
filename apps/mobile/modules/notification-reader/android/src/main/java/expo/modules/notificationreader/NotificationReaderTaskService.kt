package expo.modules.notificationreader

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/** Runs the JavaScript drain; with the app open the task runs in the live JS context. */
class NotificationReaderTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig =
    HeadlessJsTaskConfig(
      CapturePolicy.TASK_NAME,
      WritableNativeMap(),
      CapturePolicy.TASK_TIMEOUT_MS,
      CapturePolicy.TASK_ALLOWED_IN_FOREGROUND,
    )
}
