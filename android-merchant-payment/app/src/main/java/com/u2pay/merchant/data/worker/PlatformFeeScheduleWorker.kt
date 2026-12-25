package com.u2pay.merchant.data.worker

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.u2pay.merchant.data.remote.RetrofitClient
import com.u2pay.merchant.data.remote.SchedulePlatformFeeRequest
import java.util.concurrent.TimeUnit

/**
 * Resilient background worker that guarantees the backend is notified to schedule
 * the 4-8 hour delayed merchant Platform Fee deduction even if the initial network
 * call fails right after customer payment completion.
 */
class PlatformFeeScheduleWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val transactionId = inputData.getString(KEY_TRANSACTION_ID) ?: return Result.failure()
        val merchantId = inputData.getString(KEY_MERCHANT_ID) ?: return Result.failure()
        val originalCost = inputData.getDouble(KEY_ORIGINAL_COST, -1.0)
        val platformFeePct = inputData.getDouble(KEY_PLATFORM_FEE_PCT, -1.0)
        val platformFeeAmt = inputData.getDouble(KEY_PLATFORM_FEE_AMT, -1.0)
        val delayHours = inputData.getInt(KEY_DELAY_HOURS, 6).coerceIn(4, 8)
        val scheduledForMs = inputData.getLong(KEY_SCHEDULED_FOR_MS, 0L)
        val authToken = inputData.getString(KEY_AUTH_TOKEN)

        if (originalCost <= 0.0 || platformFeePct < 0.0 || platformFeeAmt < 0.0 || scheduledForMs <= 0L) {
            return Result.failure()
        }

        val api = RetrofitClient.createMerchantPaymentApi { authToken }

        return try {
            val response = api.schedulePlatformFeeDeduction(
                SchedulePlatformFeeRequest(
                    transactionId = transactionId,
                    merchantId = merchantId,
                    originalCost = originalCost,
                    platformFeePercentage = platformFeePct,
                    platformFeeAmount = platformFeeAmt,
                    delayHours = delayHours,
                    scheduledForEpochMs = scheduledForMs
                )
            )
            if (response.isSuccessful) {
                Result.success()
            } else if (response.code() in 500..599 || response.code() == 429) {
                Result.retry()
            } else {
                Result.failure()
            }
        } catch (_: Exception) {
            Result.retry()
        }
    }

    companion object {
        private const val KEY_TRANSACTION_ID = "transaction_id"
        private const val KEY_MERCHANT_ID = "merchant_id"
        private const val KEY_ORIGINAL_COST = "original_cost"
        private const val KEY_PLATFORM_FEE_PCT = "platform_fee_pct"
        private const val KEY_PLATFORM_FEE_AMT = "platform_fee_amt"
        private const val KEY_DELAY_HOURS = "delay_hours"
        private const val KEY_SCHEDULED_FOR_MS = "scheduled_for_ms"
        private const val KEY_AUTH_TOKEN = "auth_token"

        fun enqueueRetry(
            context: Context,
            transactionId: String,
            merchantId: String,
            originalCost: Double,
            platformFeePercentage: Double,
            platformFeeAmount: Double,
            delayHours: Int,
            scheduledForEpochMs: Long,
            authToken: String?
        ) {
            val input = Data.Builder()
                .putString(KEY_TRANSACTION_ID, transactionId)
                .putString(KEY_MERCHANT_ID, merchantId)
                .putDouble(KEY_ORIGINAL_COST, originalCost)
                .putDouble(KEY_PLATFORM_FEE_PCT, platformFeePercentage)
                .putDouble(KEY_PLATFORM_FEE_AMT, platformFeeAmount)
                .putInt(KEY_DELAY_HOURS, delayHours.coerceIn(4, 8))
                .putLong(KEY_SCHEDULED_FOR_MS, scheduledForEpochMs)
                .apply { if (!authToken.isNullOrBlank()) putString(KEY_AUTH_TOKEN, authToken) }
                .build()

            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

            val workRequest = OneTimeWorkRequestBuilder<PlatformFeeScheduleWorker>()
                .setInputData(input)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
                "schedule_platform_fee_$transactionId",
                ExistingWorkPolicy.KEEP,
                workRequest
            )
        }
    }
}
