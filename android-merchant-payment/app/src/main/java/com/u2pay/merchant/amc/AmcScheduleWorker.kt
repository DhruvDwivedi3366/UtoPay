package com.u2pay.merchant.amc

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Periodic WorkManager job that synchronizes the user's AMC billing status with
 * the U2Pay backend and delivers **transparent** pre-debit and debit notifications
 * per RBI e-Mandate / PayU Standing Instruction guidelines.
 *
 * Note: Actual monthly recurring deductions are executed authoritatively on the
 * backend server via PayU's `si_transaction` API on the admin-configured date so
 * charges occur reliably even when the user's device is offline.
 */
class AmcScheduleWorker(
    appContext: Context,
    params: WorkerParameters,
    private val repository: AmcRepository
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val statusResult = repository.getUserStatus()
        val status = statusResult.getOrElse {
            return Result.retry()
        }

        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val seenIds = prefs.getStringSet(KEY_SEEN_NOTIFICATIONS, emptySet())?.toMutableSet()
            ?: mutableSetOf()

        ensureNotificationChannel()

        var updated = false
        for (notice in status.notifications) {
            if (seenIds.contains(notice.notificationId)) continue
            showTransparentNotice(notice)
            seenIds.add(notice.notificationId)
            updated = true
        }

        if (updated) {
            // Keep bounded cache of recent notification IDs
            val trimmed = seenIds.toList().takeLast(200).toSet()
            prefs.edit().putStringSet(KEY_SEEN_NOTIFICATIONS, trimmed).apply()
        }

        return Result.success()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE)
                as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AMC Billing Alerts",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Pre-debit notices and monthly AMC receipts processed via PayU."
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun showTransparentNotice(notice: AmcNotificationDto) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(notice.title)
            .setContentText(notice.message)
            .setStyle(NotificationCompat.BigTextStyle().bigText(notice.message))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .build()

        NotificationManagerCompat.from(applicationContext)
            .notify(notice.notificationId.hashCode(), notification)
    }

    companion object {
        private const val UNIQUE_WORK_NAME = "u2pay_amc_billing_sync"
        private const val CHANNEL_ID = "u2pay_amc_alerts"
        private const val PREFS_NAME = "u2pay_amc_prefs"
        private const val KEY_SEEN_NOTIFICATIONS = "seen_notification_ids"

        /**
         * Enqueues a daily background sync checking for upcoming AMC pre-debit
         * notices and confirmed PayU recurring debit receipts.
         */
        fun enqueueDailySync(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val request = PeriodicWorkRequestBuilder<AmcScheduleWorker>(12, TimeUnit.HOURS)
                .setConstraints(constraints)
                .build()

            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }
    }
}
