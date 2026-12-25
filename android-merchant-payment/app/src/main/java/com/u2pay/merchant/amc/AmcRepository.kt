package com.u2pay.merchant.amc

import kotlin.math.roundToLong

/**
 * Repository wrapping the U2Pay AMC REST API with safe Kotlin [Result] handling.
 * Every financial rule (annual / 12 calculation, PayU SHA-512 signing, mandate
 * verification) is enforced authoritatively on the backend server.
 */
class AmcRepository(
    private val api: AmcApiService,
    private val tokenProvider: suspend () -> String
) {

    private suspend fun bearer(): String = "Bearer ${tokenProvider().trim()}"

    suspend fun getAdminOverview(): Result<AmcAdminOverviewResponse> = runCatching {
        api.getAdminOverview(bearer())
    }

    suspend fun updateAdminConfig(
        enabled: Boolean,
        annualAmount: Double,
        deductionDay: Int
    ): Result<AmcConfigDto> = runCatching {
        require(annualAmount in 0.0..1_000_000.0) {
            "Annual AMC amount must be between ₹0 and ₹10,00,000."
        }
        require(!enabled || annualAmount > 0.0) {
            "Set an Annual AMC amount greater than ₹0 before enabling AMC."
        }
        require(deductionDay in 1..31) {
            "Monthly deduction date must be between 1 and 31."
        }

        val response = api.updateAdminConfig(
            bearerToken = bearer(),
            request = UpdateAmcConfigRequest(
                enabled = enabled,
                annualAmount = roundToPaise(annualAmount),
                deductionDay = deductionDay
            )
        )
        response.config
    }

    suspend fun runDueCycle(): Result<RunAmcCycleResponse> = runCatching {
        api.runDueCycle(bearer())
    }

    suspend fun getUserStatus(): Result<AmcUserStatusResponse> = runCatching {
        api.getUserStatus(bearer())
    }

    suspend fun initiateMandate(
        consentAccepted: Boolean,
        phone: String? = null
    ): Result<PayUAmcCheckoutPayload> = runCatching {
        require(consentAccepted) {
            "Explicit user consent is required before authorizing a PayU recurring mandate."
        }
        api.initiateMandate(
            bearerToken = bearer(),
            request = InitiateAmcMandateRequest(
                consentAccepted = true,
                phone = phone?.trim()?.takeIf { it.isNotEmpty() }
            )
        )
    }

    suspend fun revokeMandate(): Result<AmcMandateDto> = runCatching {
        api.revokeMandate(bearer()).mandate
    }

    companion object {
        /** Computes Monthly AMC = Annual AMC ÷ 12 rounded to 2 decimal places (paise). */
        fun computeMonthlyAmount(annualAmount: Double): Double {
            if (!annualAmount.isFinite() || annualAmount <= 0.0) return 0.0
            return roundToPaise(annualAmount / 12.0)
        }

        private fun roundToPaise(value: Double): Double {
            return (value * 100.0).roundToLong() / 100.0
        }
    }
}
