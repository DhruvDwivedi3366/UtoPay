package com.u2pay.merchant.data.remote

import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST

/**
 * Customer checkout completion payload.
 * Sends ONLY customer-facing amounts (Original Cost + GST) — no platform fee is
 * charged to the customer.
 */
data class CompleteMerchantPaymentRequest(
    val transactionId: String,
    val merchantId: String,
    val merchantName: String,
    val orderReference: String,
    val originalCost: Double,
    val gstPercentage: Double,
    val gstAmount: Double,
    val totalChargedToCustomer: Double,
    val paymentMethod: String,
    val currency: String = "INR"
)

data class CompleteMerchantPaymentResponse(
    val success: Boolean,
    val transactionId: String,
    val referenceId: String,
    val status: String,
    val completedAt: String,
    val merchantWalletCredited: Double
)

/**
 * Backend notification payload sent silently after payment succeeds so the server
 * schedules automatic deduction of [platformFeeAmount] from the merchant's wallet
 * after [delayHours] (between 4 and 8 hours).
 */
data class SchedulePlatformFeeRequest(
    val transactionId: String,
    val merchantId: String,
    val originalCost: Double,
    val platformFeePercentage: Double,
    val platformFeeAmount: Double,
    val delayHours: Int,
    val scheduledForEpochMs: Long
)

data class SchedulePlatformFeeResponse(
    val success: Boolean,
    val jobId: String,
    val transactionId: String,
    val merchantId: String,
    val platformFeeAmount: Double,
    val delayHours: Int,
    val scheduledForIso: String,
    val status: String
)

data class PlatformFeeJobSummary(
    val jobId: String,
    val transactionId: String,
    val merchantId: String,
    val platformFeeAmount: Double,
    val delayHours: Int,
    val scheduledForIso: String,
    val status: String
)

data class PlatformFeeJobsResponse(
    val merchantWalletBalance: Double,
    val jobs: List<PlatformFeeJobSummary>
)

interface MerchantPaymentApiService {

    @POST("api/merchant/payments/complete")
    suspend fun completePayment(
        @Body request: CompleteMerchantPaymentRequest
    ): Response<CompleteMerchantPaymentResponse>

    @POST("api/merchant/platform-fee/schedule")
    suspend fun schedulePlatformFeeDeduction(
        @Body request: SchedulePlatformFeeRequest
    ): Response<SchedulePlatformFeeResponse>

    @GET("api/merchant/platform-fee/jobs")
    suspend fun getScheduledPlatformFeeJobs(): Response<PlatformFeeJobsResponse>
}
