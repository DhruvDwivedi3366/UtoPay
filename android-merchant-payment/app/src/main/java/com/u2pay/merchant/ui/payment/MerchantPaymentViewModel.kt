package com.u2pay.merchant.ui.payment

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.u2pay.merchant.data.model.CustomerCheckoutBreakdown
import com.u2pay.merchant.data.model.MerchantCheckoutUiState
import com.u2pay.merchant.data.model.PaymentFeeConfig
import com.u2pay.merchant.data.model.PaymentMethod
import com.u2pay.merchant.data.model.PaymentProcessState
import com.u2pay.merchant.data.repository.MerchantPaymentRepository
import com.u2pay.merchant.domain.calculator.PaymentCalculator
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.math.BigDecimal

/**
 * MVVM ViewModel driving the Merchant Customer Checkout screen.
 *
 * Keeps [feeConfig] (including the configurable GST % and Platform Fee %) internal
 * to the ViewModel/Repository boundary, exposing ONLY [CustomerCheckoutBreakdown]
 * (Original Cost + GST) in [uiState].
 */
class MerchantPaymentViewModel(
    private val repository: MerchantPaymentRepository,
    private val calculator: PaymentCalculator = PaymentCalculator(),
    initialConfig: PaymentFeeConfig = PaymentFeeConfig()
) : ViewModel() {

    private var feeConfig: PaymentFeeConfig = initialConfig

    private val _uiState = MutableStateFlow(
        MerchantCheckoutUiState(
            breakdown = CustomerCheckoutBreakdown.empty(
                gstPercentage = feeConfig.gstPercentage.stripTrailingZeros(),
                currencySymbol = feeConfig.currencySymbol
            )
        )
    )
    val uiState: StateFlow<MerchantCheckoutUiState> = _uiState.asStateFlow()

    /**
     * Updates configurable GST and Platform Fee percentages (e.g. from backend remote config).
     * Recomputes ONLY the customer-visible GST breakdown on the UI state.
     */
    fun updateFeeConfig(newConfig: PaymentFeeConfig) {
        feeConfig = newConfig
        recalculateForInput(_uiState.value.amountInput)
    }

    fun onAmountInputChanged(rawAmount: String) {
        recalculateForInput(rawAmount)
    }

    fun onPresetAmountSelected(presetAmount: String) {
        recalculateForInput(presetAmount)
    }

    fun onPaymentMethodSelected(method: PaymentMethod) {
        _uiState.update { state ->
            state.copy(selectedPaymentMethod = method)
        }
    }

    private fun recalculateForInput(rawInput: String) {
        val parsed = calculator.parsePositiveAmount(rawInput)
        if (parsed == null) {
            val validationError = if (rawInput.isBlank()) {
                null
            } else {
                "Enter a valid amount greater than zero"
            }
            _uiState.update { state ->
                state.copy(
                    amountInput = rawInput,
                    breakdown = CustomerCheckoutBreakdown.empty(
                        gstPercentage = feeConfig.gstPercentage.stripTrailingZeros(),
                        currencySymbol = feeConfig.currencySymbol
                    ),
                    isAmountValid = false,
                    validationError = validationError,
                    processState = if (state.processState is PaymentProcessState.Error) {
                        PaymentProcessState.Idle
                    } else {
                        state.processState
                    }
                )
            }
            return
        }

        if (parsed > BigDecimal("500000.00")) {
            _uiState.update { state ->
                state.copy(
                    amountInput = rawInput,
                    isAmountValid = false,
                    validationError = "Maximum single checkout limit is ${feeConfig.currencySymbol}5,00,000"
                )
            }
            return
        }

        val customerBreakdown = calculator.calculateCustomerBreakdown(
            originalCost = parsed,
            config = feeConfig
        )

        _uiState.update { state ->
            state.copy(
                amountInput = rawInput,
                breakdown = customerBreakdown,
                isAmountValid = true,
                validationError = null,
                processState = if (state.processState is PaymentProcessState.Error) {
                    PaymentProcessState.Idle
                } else {
                    state.processState
                }
            )
        }
    }

    fun submitPayment() {
        val snapshot = _uiState.value
        if (!snapshot.isPayButtonEnabled) return

        _uiState.update { it.copy(processState = PaymentProcessState.Processing) }

        viewModelScope.launch {
            val result = repository.processPaymentAndSchedulePlatformFee(
                merchantId = snapshot.merchantId,
                merchantName = snapshot.merchantName,
                orderReference = snapshot.orderReference,
                paymentMethod = snapshot.selectedPaymentMethod,
                customerBreakdown = snapshot.breakdown,
                feeConfig = feeConfig
            )

            result.fold(
                onSuccess = { receipt ->
                    _uiState.update {
                        it.copy(processState = PaymentProcessState.Success(receipt))
                    }
                },
                onFailure = { error ->
                    _uiState.update {
                        it.copy(
                            processState = PaymentProcessState.Error(
                                error.message ?: "Unable to process payment. Please try again."
                            )
                        )
                    }
                }
            )
        }
    }

    fun startNewPayment() {
        _uiState.update {
            MerchantCheckoutUiState(
                merchantId = it.merchantId,
                merchantName = it.merchantName,
                orderReference = "INV-2026-${(1043..9999).random()}",
                breakdown = CustomerCheckoutBreakdown.empty(
                    gstPercentage = feeConfig.gstPercentage.stripTrailingZeros(),
                    currencySymbol = feeConfig.currencySymbol
                )
            )
        }
    }

    class Factory(
        private val repository: MerchantPaymentRepository,
        private val initialConfig: PaymentFeeConfig = PaymentFeeConfig()
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            if (modelClass.isAssignableFrom(MerchantPaymentViewModel::class.java)) {
                return MerchantPaymentViewModel(
                    repository = repository,
                    initialConfig = initialConfig
                ) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
    }
}
