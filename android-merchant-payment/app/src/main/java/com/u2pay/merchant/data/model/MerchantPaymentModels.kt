package com.u2pay.merchant.data.model

import java.math.BigDecimal

/**
 * Configurable tax and merchant settlement fee policy.
 *
 * - [gstPercentage]: Defaults to 18.00% and is shown clearly to the customer.
 * - [platformFeePercentage]: Configurable merchant platform fee (default 2.00%).
 *   This fee is NEVER displayed or charged to the customer at checkout; instead,
 *   it is scheduled for automatic deduction from the merchant's wallet 4-8 hours
 *   after payment completion.
 */
data class PaymentFeeConfig(
    val gstPercentage: BigDecimal = BigDecimal("18.00"),
    val platformFeePercentage: BigDecimal = BigDecimal("2.00"),
    val minDeductionDelayHours: Int = 4,
    val maxDeductionDelayHours: Int = 8,
    val currencyCode: String = "INR",
    val currencySymbol: String = "₹"
) {
    init {
        require(gstPercentage >= BigDecimal.ZERO && gstPercentage <= BigDecimal("50.00")) {
            "GST percentage must be between 0% and 50%."
        }
        require(platformFeePercentage >= BigDecimal.ZERO && platformFeePercentage <= BigDecimal("25.00")) {
            "Platform fee percentage must be between 0% and 25%."
        }
        require(minDeductionDelayHours in 4..8) {
            "Minimum deduction delay must be within 4 to 8 hours."
        }
        require(maxDeductionDelayHours in minDeductionDelayHours..8) {
            "Maximum deduction delay must be between minDeductionDelayHours and 8 hours."
        }
    }
}

/**
 * Customer-facing checkout breakdown.
 *
 * SECURITY / UX INVARIANT:
 * This model intentionally excludes any platform-fee fields so that the
 * customer checkout screen and customer receipt can NEVER accidentally
 * display or charge the merchant platform fee.
 */
data class CustomerCheckoutBreakdown(
    val originalCost: BigDecimal,
    val gstPercentage: BigDecimal,
    val gstAmount: BigDecimal,
    val totalPayable: BigDecimal,
    val currencySymbol: String = "₹"
) {
    companion object {
        fun empty(gstPercentage: BigDecimal, currencySymbol: String = "₹"): CustomerCheckoutBreakdown {
            val zero = BigDecimal("0.00")
            return CustomerCheckoutBreakdown(
                originalCost = zero,
                gstPercentage = gstPercentage,
                gstAmount = zero,
                totalPayable = zero,
                currencySymbol = currencySymbol
            )
        }
    }
}

/**
 * Internal-only merchant settlement & deferred platform-fee calculation.
 * Used exclusively by the repository/backend scheduling layer after a customer
 * payment succeeds. Never bound to customer-facing UI state.
 */
data class InternalMerchantSettlement(
    val transactionId: String,
    val merchantId: String,
    val originalCost: BigDecimal,
    val gstAmount: BigDecimal,
    val customerPaidTotal: BigDecimal,
    val platformFeePercentage: BigDecimal,
    val platformFeeAmount: BigDecimal,
    val scheduledDelayHours: Int,
    val scheduledDeductionAtEpochMs: Long,
    val netMerchantCreditAfterFee: BigDecimal
)

enum class PaymentMethod(val label: String) {
    UPI("UPI"),
    CARD("Card"),
    WALLET("Wallet")
}

/**
 * Customer-safe receipt returned after payment completion.
 * Contains ONLY Original Cost, GST, and Total Paid.
 */
data class CustomerPaymentReceipt(
    val transactionId: String,
    val referenceId: String,
    val merchantName: String,
    val orderReference: String,
    val paymentMethod: PaymentMethod,
    val breakdown: CustomerCheckoutBreakdown,
    val completedAtIso: String
)

sealed class PaymentProcessState {
    data object Idle : PaymentProcessState()
    data object Processing : PaymentProcessState()
    data class Success(val receipt: CustomerPaymentReceipt) : PaymentProcessState()
    data class Error(val message: String) : PaymentProcessState()
}

/**
 * Immutable MVVM UI state for [com.u2pay.merchant.ui.payment.MerchantPaymentActivity].
 * Notice: No platform fee information exists anywhere in this state.
 */
data class MerchantCheckoutUiState(
    val merchantId: String = "merch_u2pay_001",
    val merchantName: String = "Apex Retail & Services",
    val orderReference: String = "INV-2026-1042",
    val amountInput: String = "",
    val selectedPaymentMethod: PaymentMethod = PaymentMethod.UPI,
    val breakdown: CustomerCheckoutBreakdown = CustomerCheckoutBreakdown.empty(BigDecimal("18.00")),
    val isAmountValid: Boolean = false,
    val validationError: String? = null,
    val processState: PaymentProcessState = PaymentProcessState.Idle
) {
    val isPayButtonEnabled: Boolean
        get() = isAmountValid && processState !is PaymentProcessState.Processing
}
