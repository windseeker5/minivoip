package com.kdresdell.minivoip

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.UpdateAvailability

/**
 * Play version only (BuildConfig.PLAY_STORE): the "Update" button hands the
 * update to Google Play instead of downloading the APK ourselves (Play
 * forbids self-installing apps). Tries Google's full-screen "update now"
 * first; if Play has nothing to offer yet, or that screen isn't available
 * (e.g. an older Play Store), opens the app's Play Store page, which has an Update button.
 */
object PlayStoreUpdate {
    fun start(context: Context) {
        val activity = context.findActivity()
        val manager = AppUpdateManagerFactory.create(context)
        manager.appUpdateInfo
            .addOnSuccessListener { info ->
                val ready = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE &&
                    info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)
                val started = ready && activity != null && try {
                    manager.startUpdateFlowForResult(
                        info, activity, AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build(), 4242
                    )
                } catch (e: Exception) {
                    false
                }
                if (!started) openStorePage(context)
            }
            .addOnFailureListener { openStorePage(context) }
    }

    private fun openStorePage(context: Context) {
        val id = context.packageName
        val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$id"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(market)
        } catch (e: ActivityNotFoundException) {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$id"))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    private tailrec fun Context.findActivity(): Activity? = when (this) {
        is Activity -> this
        is ContextWrapper -> baseContext.findActivity()
        else -> null
    }
}
