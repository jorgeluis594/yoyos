package expo.modules.apprestart

import android.content.Intent
import android.os.Process
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Restarts the whole process. A downloaded update is applied this way because expo-updates watches
 * for one that crashes only from a process start, not after reloading the JavaScript.
 */
class AppRestartModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AppRestart")

    AsyncFunction("restart") {
      val activity = appContext.currentActivity
        ?: throw CodedException("ERR_APP_RESTART", "There is no activity to restart from", null)
      val component = activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.component
        ?: throw CodedException("ERR_APP_RESTART", "The app has no launcher activity", null)
      // A failed start throws and the process is kept.
      activity.startActivity(Intent.makeRestartActivityTask(component))
      Process.killProcess(Process.myPid())
    }.runOnQueue(Queues.MAIN)
  }
}
