package com.u2pay.merchant.amc

import com.google.gson.annotations.SerializedName

/**
 * Shared DTOs matching the U2Pay backend `/api/amc/*` and PayU Standing Instruction
 * checkout contracts. Zero PayU salts or secrets are ever stored in Android models.
 */
data class AmcConfigDto(
    val enabled: Boolean,
    val annualAmount: Double,
    val monthlyAmount: Double, // Always server-computed as annualAmount / 12
    val deductionDay: Int,     // 1..31 (clamped to month-end on shorter months)
    val preDebitNoticeHours: Int = 24,
    val currency: String = "INR",
    val payuEnvironment: String = "test", // "test" or "production"
    val payuConfigured: Boolean = false,
    val nextBillingDateIst: String? = null,
    val updatedAt: String = "",
    val updatedByUid: String? = null,
    val updatedByEmail: String? = null
)

data class AmcMandateDto(
    val mandateId: String,
    val userUid: String,
    val userName: String,
    val userEmail: String,
    val status: String, // NOT_AUTHORIZED, PENDING_AUTH, ACTIVE, REVOKED, FAILED
    val payuEnvironment: String,
    val authTxnid: String,
    val authMihpayid: String? = null,
    val maxMonthlyAmount: Double,
    val billingCycle: String = "MONTHLY",
    val deductionDay: Int,
    val consentAcceptedAt: String,
    val activatedAt: String? = null,
    val revokedAt: String? = null,
    val lastError: String? = null,
    val updatedAt: String = ""
)

data class AmcDeductionDto(
    val deductionId: String,
    val billingCycle: String,
    val scheduledDateIst: String,
    val userUid: String,
    val userName: String,
    val userEmail: String,
    val mandateId: String? = null,
    val annualAmountSnapshot: Double,
    val monthlyAmount: Double,
    val currency: String = "INR",
    val status: String, // PRE_DEBIT_NOTIFIED, INITIATED, SUCCESS, FAILED, SKIPPED_*
    val payuTxnid: String? = null,
    val payuMihpayid: String? = null,
    val payuBankRef: String? = null,
    val ledgerTransactionId: String? = null,
    val notificationSentAt: String? = null,
    val failureReason: String? = null,
    val createdAt: String = "",
    val updatedAt: String = ""
)

data class AmcNotificationDto(
    val notificationId: String,
    val userUid: String,
    val type: String, // PRE_DEBIT_NOTICE, DEBIT_SUCCESS, DEBIT_FAILED, MANDATE_ACTIVE, MANDATE_REVOKED
    val title: String,
    val message: String,
    val amount: Double? = null,
    val billingCycle: String? = null,
    val scheduledDateIst: String? = null,
    val deductionId: String? = null,
    val createdAt: String = ""
)

data class AmcStatsDto(
    val activeMandates: Int,
    val pendingMandates: Int,
    val totalCollected: Double,
    val successfulDeductions: Int,
    val failedDeductions: Int,
    val pendingNotices: Int
)

data class AmcAdminOverviewResponse(
    val config: AmcConfigDto,
    val stats: AmcStatsDto,
    val mandates: List<AmcMandateDto>,
    val deductions: List<AmcDeductionDto>,
    val recentNotifications: List<AmcNotificationDto>
)

data class AmcUserStatusResponse(
    val config: AmcConfigDto,
    val mandate: AmcMandateDto? = null,
    val deductions: List<AmcDeductionDto>,
    val notifications: List<AmcNotificationDto>
)

data class UpdateAmcConfigRequest(
    val enabled: Boolean,
    val annualAmount: Double,
    val deductionDay: Int
)

data class UpdateAmcConfigResponse(
    val success: Boolean,
    val config: AmcConfigDto
)

data class RunAmcCycleSummary(
    val billingCycle: String,
    val scheduledDateIst: String,
    val noticesSent: Int,
    val debitedCount: Int,
    val failedCount: Int,
    val skippedCount: Int
)

data class RunAmcCycleResponse(
    val success: Boolean,
    val summary: RunAmcCycleSummary,
    val config: AmcConfigDto
)

data class InitiateAmcMandateRequest(
    val consentAccepted: Boolean,
    val phone: String? = null
)

data class PayUAmcCheckoutPayload(
    val actionUrl: String,
    val environment: String, // "test" or "production"
    val mandateId: String,
    val txnid: String,
    @SerializedName("fields")
    val fields: Map<String, String>
)

data class RevokeAmcMandateResponse(
    val success: Boolean,
    val mandate: AmcMandateDto
)
