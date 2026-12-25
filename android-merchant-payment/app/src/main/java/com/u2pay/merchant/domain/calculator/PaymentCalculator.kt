package com.u2pay.merchant.domain.calculator

import com.u2pay.merchant.data.model.CustomerCheckoutBreakdown
import com.u2pay.merchant.data.model.InternalMerchantSettlement
import com.u2pay.merchant.data.model.PaymentFeeConfig
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/**
 * Pure, deterministic currency calculator using [BigDecimal] with [RoundingMode.HALF_UP]
 * to eliminate floating-point rounding drift in payment & GST totals.
 */
class PaymentCalculator {

    companion object {
        private val ONE_HUNDRED = BigDecimal("100")
        private const val MONEY_SCALE = 2
    }

    /**
     * Parses a user-entered monetary string safely into a scaled [BigDecimal],
     * returning null when the input is blank, malformed, or non-positive.
     */
    fun parsePositiveAmount(rawInput: String): BigDecimal? {
        val cleaned = rawInput.trim().replace(",", "")
        if (cleaned.isEmpty()) return null
        val parsed = cleaned.toBigDecimalOrNull() ?: return null
        if (parsed <= BigDecimal.ZERO) return null
        return parsed.setScale(MONEY_SCALE, RoundingMode.HALF_UP)
    }

    /**
     * Computes ONLY the customer-visible checkout breakdown:
     *   GST Amount    = Original Cost * (gstPercentage / 100)
     *   Total Payable = Original Cost + GST Amount
     *
     * Platform Fee is intentionally omitted from customer calculation and checkout.
     */
    fun calculateCustomerBreakdown(
        originalCost: BigDecimal,
        config: PaymentFeeConfig
    ): CustomerCheckoutBreakdown {
        val normalizedOriginal = originalCost.max(BigDecimal.ZERO)
            .setScale(MONEY_SCALE, RoundingMode.HALF_UP)

        val gstAmount = normalizedOriginal
            .multiply(config.gstPercentage)
            .divide(ONE_HUNDRED, MONEY_SCALE, RoundingMode.HALF_UP)

        val totalPayable = normalizedOriginal
            .add(gstAmount)
            .setScale(MONEY_SCALE, RoundingMode.HALF_UP)

        return CustomerCheckoutBreakdown(
            originalCost = normalizedOriginal,
            gstPercentage = config.gstPercentage.stripTrailingZeros(),
            gstAmount = gstAmount,
            totalPayable = totalPayable,
            currencySymbol = config.currencySymbol
        )
    }

    /**
     * Calculates the merchant-side Platform Fee internally after payment success.
     * Platform Fee is computed on the Original Cost (excluding GST pass-through)
     * and scheduled for delayed deduction from the merchant wallet after 4-8 hours.
     */
    fun calculateInternalSettlement(
        transactionId: String,
        merchantId: String,
        customerBreakdown: CustomerCheckoutBreakdown,
        config: PaymentFeeConfig,
        completedAtEpochMs: Long = System.currentTimeMillis(),
        delayHoursOverride: Int? = null
    ): InternalMerchantSettlement {
        val platformFeeAmount = customerBreakdown.originalCost
            .multiply(config.platformFeePercentage)
            .divide(ONE_HUNDRED, MONEY_SCALE, RoundingMode.HALF_UP)

        val delayHours = selectDeductionDelayHours(config, delayHoursOverride)
        val scheduledEpochMs = completedAtEpochMs + TimeUnit.HOURS.toMillis(delayHours.toLong())

        // Merchant initially receives customerPaidTotal at payment time; after 4-8h,
        // platformFeeAmount is auto-deducted from the merchant's wallet balance.
        val netAfterFee = customerBreakdown.totalPayable
            .subtract(platformFeeAmount)
            .max(BigDecimal.ZERO)
            .setScale(MONEY_SCALE, RoundingMode.HALF_UP)

        return InternalMerchantSettlement(
            transactionId = transactionId,
            merchantId = merchantId,
            originalCost = customerBreakdown.originalCost,
            gstAmount = customerBreakdown.gstAmount,
            customerPaidTotal = customerBreakdown.totalPayable,
            platformFeePercentage = config.platformFeePercentage,
            platformFeeAmount = platformFeeAmount,
            scheduledDelayHours = delayHours,
            scheduledDeductionAtEpochMs = scheduledEpochMs,
            netMerchantCreditAfterFee = netAfterFee
        )
    }

    /**
     * Selects a delay strictly within [config.minDeductionDelayHours]..[config.maxDeductionDelayHours]
     * (4 to 8 hours by default).
     */
    fun selectDeductionDelayHours(
        config: PaymentFeeConfig,
        overrideHours: Int? = null
    ): Int {
        if (overrideHours != null) {
            return overrideHours.coerceIn(config.minDeductionDelayHours, config.maxDeductionDelayHours)
        }
        if (config.minDeductionDelayHours == config.maxDeductionDelayHours) {
            return config.minDeductionDelayHours
        }
        return Random.nextInt(
            from = config.minDeductionDelayHours,
            until = config.maxDeductionDelayHours + 1
        )
    }
}
