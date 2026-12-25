package com.u2pay.merchant.data.repository

import android.content.Context
import com.u2pay.merchant.data.model.CustomerCheckoutBreakdown
import com.u2pay.merchant.data.model.CustomerPaymentReceipt
import com.u2pay.merchant.data.model.PaymentFeeConfig
import com.u2pay.merchant.data.model.PaymentMethod
import com.u2pay.merchant.data.remote.CompleteMerchantPaymentRequest
import com.u2pay.merchant.data.remote.MerchantPaymentApiService
import com.u2pay.merchant.data.remote.SchedulePlatformFeeRequest
import com.u2pay.merchant.data.worker.PlatformFeeScheduleWorker
import com.u2pay.merchant.domain.calculator.PaymentCalculator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

/**
 * Coordinates customer payment processing and silent post-payment scheduling of the
 * merchant's delayed Platform Fee deduction (4 to 8 hours after completion).
 */
class MerchantPaymentRepository(
    private val appContext: Context,
    private val apiService: MerchantPaymentApiService,
    private val calculator: PaymentCalculator = PaymentCalculator(),
    private val authTokenProvider: () -> String? = { null }
) {

    /**
     * Executes the complete payment flow:
     * 1. Charges ONLY Original Cost + GST to the customer via backend payment API.
     * 2. Immediately upon payment success, computes the internal Platform Fee and
     *    notifies the backend to schedule deduction from the merchant's wallet
     *    after a 4-8 hour delay.
     * 3. If the scheduling notification fails due to transient connectivity issues,
     *    queues a WorkManager retry job silently without failing the customer's receipt.
     */
    suspend fun processPaymentAndSchedulePlatformFee(
        merchantId: String,
        merchantName: String,
        orderReference: String,
        paymentMethod: PaymentMethod,
        customerBreakdown: CustomerCheckoutBreakdown,
        feeConfig: PaymentFeeConfig
    ): Result<CustomerPaymentReceipt> = withContext(Dispatchers.IO) {
        val transactionId = "TXN-${UUID.randomUUID().toString().take(12).uppercase()}"

        try {
            // Step 1: Complete customer payment (Original Cost + GST ONLY)
            val completeRes = apiService.completePayment(
                CompleteMerchantPaymentRequest(
                    transactionId = transactionId,
                    merchantId = merchantId,
                    merchantName = merchantName,
                    orderReference = orderReference,
                    originalCost = customerBreakdown.originalCost.toDouble(),
                    gstPercentage = customerBreakdown.gstPercentage.toDouble(),
                    gstAmount = customerBreakdown.gstAmount.toDouble(),
                    totalChargedToCustomer = customerBreakdown.totalPayable.toDouble(),
                    paymentMethod = paymentMethod.name,
                    currency = feeConfig.currencyCode
                )
            )

            if (!completeRes.isSuccessful || completeRes.body()?.success != true) {
                val errMsg = completeRes.errorBody()?.string()?.takeIf { it.isNotBlank() }
                    ?: "Payment authorization failed (${completeRes.code()}). Please try again."
                return@withContext Result.failure(IllegalStateException(errMsg))
            }

            val body = completeRes.body()!!

            // Step 2: Silently compute merchant platform fee & notify backend to deduct after 4-8 hours
            val settlement = calculator.calculateInternalSettlement(
                transactionId = body.transactionId,
                merchantId = merchantId,
                customerBreakdown = customerBreakdown,
                config = feeConfig
            )

            if (settlement.platformFeeAmount.signum() > 0) {
                notifyBackendForDelayedPlatformFeeDeduction(
                    transactionId = settlement.transactionId,
                    merchantId = settlement.merchantId,
                    originalCost = settlement.originalCost.toDouble(),
                    platformFeePercentage = settlement.platformFeePercentage.toDouble(),
                    platformFeeAmount = settlement.platformFeeAmount.toDouble(),
                    delayHours = settlement.scheduledDelayHours,
                    scheduledForEpochMs = settlement.scheduledDeductionAtEpochMs
                )
            }

            // Step 3: Return strictly customer-safe receipt (Original + GST only)
            Result.success(
                CustomerPaymentReceipt(
                    transactionId = body.transactionId,
                    referenceId = body.referenceId,
                    merchantName = merchantName,
                    orderReference = orderReference,
                    paymentMethod = paymentMethod,
                    breakdown = customerBreakdown,
                    completedAtIso = body.completedAt
                )
            )
        } catch (ex: Exception) {
            Result.failure(
                IllegalStateException(ex.message ?: "Network error while processing payment.", ex)
            )
        }
    }

    private suspend fun notifyBackendForDelayedPlatformFeeDeduction(
        transactionId: String,
        merchantId: String,
        originalCost: Double,
        platformFeePercentage: Double,
        platformFeeAmount: Double,
        delayHours: Int,
        scheduledForEpochMs: Long
    ) {
        val scheduledSuccessfully = try {
            val response = apiService.schedulePlatformFeeDeduction(
                SchedulePlatformFeeRequest(
                    transactionId = transactionId,
                    merchantId = merchantId,
                    originalCost = originalCost,
                    platformFeePercentage = platformFeePercentage,
                    platformFeeAmount = platformFeeAmount,
                    delayHours = delayHours,
                    scheduledForEpochMs = scheduledForEpochMs
                )
            )
            response.isSuccessful && response.body()?.success == true
        } catch (_: Exception) {
            false
        }

        // Guarantee delivery via WorkManager if immediate backend notification failed
        if (!scheduledSuccessfully) {
            PlatformFeeScheduleWorker.enqueueRetry(
                context = appContext,
                transactionId = transactionId,
                merchantId = merchantId,
                originalCost = originalCost,
                platformFeePercentage = platformFeePercentage,
                platformFeeAmount = platformFeeAmount,
                delayHours = delayHours,
                scheduledForEpochMs = scheduledForEpochMs,
                authToken = authTokenProvider()
            )
        }
    }
}
