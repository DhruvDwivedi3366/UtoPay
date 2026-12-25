package com.u2pay.merchant.amc

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AmcUiState(
    val isLoading: Boolean = false,
    val isSaving: Boolean = false,
    val adminOverview: AmcAdminOverviewResponse? = null,
    val userStatus: AmcUserStatusResponse? = null,
    val draftEnabled: Boolean = false,
    val draftAnnualAmount: String = "",
    val draftDeductionDay: Int = 5,
    val previewMonthlyAmount: Double = 0.0,
    val pendingPayUCheckout: PayUAmcCheckoutPayload? = null,
    val message: String? = null,
    val error: String? = null
)

/**
 * MVVM ViewModel driving both the Admin AMC Configuration screen and the
 * User AMC Standing Instruction consent / receipt screen.
 */
class AmcViewModel(
    private val repository: AmcRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(AmcUiState())
    val uiState: StateFlow<AmcUiState> = _uiState.asStateFlow()

    fun loadAdminOverview() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            repository.getAdminOverview()
                .onSuccess { overview ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            adminOverview = overview,
                            draftEnabled = overview.config.enabled,
                            draftAnnualAmount = if (overview.config.annualAmount > 0.0) {
                                overview.config.annualAmount.toString()
                            } else {
                                ""
                            },
                            draftDeductionDay = overview.config.deductionDay,
                            previewMonthlyAmount = overview.config.monthlyAmount
                        )
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            error = err.message ?: "Unable to load AMC admin overview."
                        )
                    }
                }
        }
    }

    fun onToggleEnabled(enabled: Boolean) {
        _uiState.update { it.copy(draftEnabled = enabled, error = null) }
    }

    fun onAnnualAmountChanged(raw: String) {
        val parsed = raw.toDoubleOrNull() ?: 0.0
        _uiState.update {
            it.copy(
                draftAnnualAmount = raw,
                previewMonthlyAmount = AmcRepository.computeMonthlyAmount(parsed),
                error = null
            )
        }
    }

    fun onDeductionDayChanged(day: Int) {
        _uiState.update { it.copy(draftDeductionDay = day.coerceIn(1, 31), error = null) }
    }

    fun saveAdminConfig() {
        val state = _uiState.value
        val annual = state.draftAnnualAmount.toDoubleOrNull() ?: -1.0
        viewModelScope.launch {
            _uiState.update { it.copy(isSaving = true, error = null, message = null) }
            repository.updateAdminConfig(
                enabled = state.draftEnabled,
                annualAmount = annual,
                deductionDay = state.draftDeductionDay
            )
                .onSuccess { config ->
                    _uiState.update {
                        it.copy(
                            isSaving = false,
                            previewMonthlyAmount = config.monthlyAmount,
                            message = "Saved: ₹${"%.2f".format(config.monthlyAmount)}/month on day ${config.deductionDay}."
                        )
                    }
                    loadAdminOverview()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isSaving = false,
                            error = err.message ?: "Failed to save AMC settings."
                        )
                    }
                }
        }
    }

    fun triggerDueCycle() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSaving = true, error = null, message = null) }
            repository.runDueCycle()
                .onSuccess { res ->
                    val s = res.summary
                    _uiState.update {
                        it.copy(
                            isSaving = false,
                            message = "Cycle ${s.billingCycle}: ${s.noticesSent} notices, ${s.debitedCount} debited, ${s.failedCount} failed."
                        )
                    }
                    loadAdminOverview()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(isSaving = false, error = err.message ?: "Unable to run AMC cycle.")
                    }
                }
        }
    }

    fun loadUserStatus() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            repository.getUserStatus()
                .onSuccess { status ->
                    _uiState.update { it.copy(isLoading = false, userStatus = status) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(isLoading = false, error = err.message ?: "Unable to load AMC status.")
                    }
                }
        }
    }

    fun authorizePayUMandate(consentAccepted: Boolean, phone: String? = null) {
        viewModelScope.launch {
            _uiState.update { it.copy(isSaving = true, error = null, pendingPayUCheckout = null) }
            repository.initiateMandate(consentAccepted = consentAccepted, phone = phone)
                .onSuccess { payload ->
                    _uiState.update { it.copy(isSaving = false, pendingPayUCheckout = payload) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(isSaving = false, error = err.message ?: "Failed to start PayU authorization.")
                    }
                }
        }
    }

    fun consumePendingCheckout() {
        _uiState.update { it.copy(pendingPayUCheckout = null) }
    }

    fun revokePayUMandate() {
        viewModelScope.launch {
            _uiState.update { it.copy(isSaving = true, error = null, message = null) }
            repository.revokeMandate()
                .onSuccess {
                    _uiState.update {
                        it.copy(isSaving = false, message = "Your PayU AMC auto-debit mandate has been cancelled.")
                    }
                    loadUserStatus()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(isSaving = false, error = err.message ?: "Failed to cancel mandate.")
                    }
                }
        }
    }
}
