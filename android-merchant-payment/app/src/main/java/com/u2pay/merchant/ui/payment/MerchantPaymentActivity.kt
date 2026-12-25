package com.u2pay.merchant.ui.payment

import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.u2pay.merchant.R
import com.u2pay.merchant.data.model.CustomerCheckoutBreakdown
import com.u2pay.merchant.data.model.MerchantCheckoutUiState
import com.u2pay.merchant.data.model.PaymentFeeConfig
import com.u2pay.merchant.data.model.PaymentMethod
import com.u2pay.merchant.data.model.PaymentProcessState
import com.u2pay.merchant.data.remote.RetrofitClient
import com.u2pay.merchant.data.repository.MerchantPaymentRepository
import com.u2pay.merchant.databinding.ActivityMerchantPaymentBinding
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Locale

/**
 * Customer-facing checkout Activity for the Merchant Payment App.
 *
 * Displays:
 * - Original Cost
 * - GST charges (configurable, default 18%)
 * - Total Payable (Original Cost + GST)
 *
 * Platform Fee is completely hidden from this UI and from the customer receipt.
 */
class MerchantPaymentActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMerchantPaymentBinding

    // Configurable GST (default 18%) and Platform Fee (default 2%, 4-8h delayed deduction).
    // Replace tokenProvider with your FirebaseAuth.getInstance().currentUser?.getIdToken() cache.
    private val feeConfig = PaymentFeeConfig(
        gstPercentage = BigDecimal("18.00"),
        platformFeePercentage = BigDecimal("2.00"),
        minDeductionDelayHours = 4,
        maxDeductionDelayHours = 8
    )

    private val viewModel: MerchantPaymentViewModel by viewModels {
        val tokenProvider: () -> String? = {
            // Provide active Firebase ID token or session bearer token here
            null
        }
        val api = RetrofitClient.createMerchantPaymentApi(tokenProvider = tokenProvider)
        val repository = MerchantPaymentRepository(
            appContext = applicationContext,
            apiService = api,
            authTokenProvider = tokenProvider
        )
        MerchantPaymentViewModel.Factory(
            repository = repository,
            initialConfig = feeConfig
        )
    }

    private val inrFormatter: NumberFormat by lazy {
        NumberFormat.getCurrencyInstance(Locale("en", "IN")).apply {
            minimumFractionDigits = 2
            maximumFractionDigits = 2
        }
    }

    private var suppressAmountWatcher = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMerchantPaymentBinding.inflate(layoutInflater)
        setContentView(binding.root)

        setupInputs()
        observeUiState()
    }

    private fun setupInputs() {
        binding.etOriginalAmount.doAfterTextChanged { editable ->
            if (suppressAmountWatcher) return@doAfterTextChanged
            viewModel.onAmountInputChanged(editable?.toString().orEmpty())
        }

        binding.chipPreset500.setOnClickListener { setAmountProgrammatically("500") }
        binding.chipPreset1000.setOnClickListener { setAmountProgrammatically("1000") }
        binding.chipPreset2500.setOnClickListener { setAmountProgrammatically("2500") }

        binding.togglePaymentMethod.addOnButtonCheckedListener { _, checkedId, isChecked ->
            if (!isChecked) return@addOnButtonCheckedListener
            val method = when (checkedId) {
                R.id.btnMethodCard -> PaymentMethod.CARD
                R.id.btnMethodWallet -> PaymentMethod.WALLET
                else -> PaymentMethod.UPI
            }
            viewModel.onPaymentMethodSelected(method)
        }

        binding.btnPayNow.setOnClickListener {
            viewModel.submitPayment()
        }

        binding.btnNewPayment.setOnClickListener {
            setAmountProgrammatically("")
            viewModel.startNewPayment()
        }
    }

    private fun setAmountProgrammatically(value: String) {
        suppressAmountWatcher = true
        binding.etOriginalAmount.setText(value)
        binding.etOriginalAmount.setSelection(value.length)
        suppressAmountWatcher = false
        viewModel.onPresetAmountSelected(value)
    }

    private fun observeUiState() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.uiState.collect { state ->
                    renderState(state)
                }
            }
        }
    }

    private fun renderState(state: MerchantCheckoutUiState) {
        binding.tvMerchantName.text = state.merchantName
        binding.tvOrderRef.text = "Invoice · ${state.orderReference}"
        binding.tilOriginalAmount.error = state.validationError

        // Render strictly Original Cost + GST ONLY
        val breakdown: CustomerCheckoutBreakdown = state.breakdown
        binding.tvOriginalCostValue.text = formatMoney(breakdown.originalCost)
        binding.tvGstLabel.text = getString(
            R.string.gst_label_format,
            breakdown.gstPercentage.toPlainString()
        )
        binding.tvGstValue.text = formatMoney(breakdown.gstAmount)
        binding.tvTotalPayableValue.text = formatMoney(breakdown.totalPayable)

        when (val process = state.processState) {
            is PaymentProcessState.Idle -> {
                binding.layoutCheckoutForm.visibility = View.VISIBLE
                binding.cardSuccessReceipt.visibility = View.GONE
                binding.progressPayment.visibility = View.GONE
                binding.tvPaymentError.visibility = View.GONE
                binding.btnPayNow.isEnabled = state.isPayButtonEnabled
                binding.btnPayNow.text = if (state.isAmountValid) {
                    getString(R.string.pay_now_amount, formatMoney(breakdown.totalPayable))
                } else {
                    getString(R.string.pay_now_default)
                }
            }

            is PaymentProcessState.Processing -> {
                binding.layoutCheckoutForm.visibility = View.VISIBLE
                binding.cardSuccessReceipt.visibility = View.GONE
                binding.progressPayment.visibility = View.VISIBLE
                binding.tvPaymentError.visibility = View.GONE
                binding.btnPayNow.isEnabled = false
                binding.btnPayNow.text = getString(R.string.processing_payment)
            }

            is PaymentProcessState.Error -> {
                binding.layoutCheckoutForm.visibility = View.VISIBLE
                binding.cardSuccessReceipt.visibility = View.GONE
                binding.progressPayment.visibility = View.GONE
                binding.tvPaymentError.visibility = View.VISIBLE
                binding.tvPaymentError.text = process.message
                binding.btnPayNow.isEnabled = state.isPayButtonEnabled
                binding.btnPayNow.text = getString(
                    R.string.pay_now_amount,
                    formatMoney(breakdown.totalPayable)
                )
            }

            is PaymentProcessState.Success -> {
                val receipt = process.receipt
                binding.layoutCheckoutForm.visibility = View.GONE
                binding.cardSuccessReceipt.visibility = View.VISIBLE
                binding.tvReceiptTotal.text = formatMoney(receipt.breakdown.totalPayable)
                binding.tvReceiptMeta.text =
                    "Paid via ${receipt.paymentMethod.label} · Ref ${receipt.referenceId}"
                binding.tvReceiptBreakdown.text = buildString {
                    append("Transaction ID: ${receipt.transactionId}\n")
                    append("Original Cost: ${formatMoney(receipt.breakdown.originalCost)}\n")
                    append(
                        "GST (${receipt.breakdown.gstPercentage.toPlainString()}%): " +
                            "${formatMoney(receipt.breakdown.gstAmount)}\n"
                    )
                    append("Total Paid: ${formatMoney(receipt.breakdown.totalPayable)}")
                }
            }
        }
    }

    private fun formatMoney(amount: BigDecimal): String = inrFormatter.format(amount)
}
