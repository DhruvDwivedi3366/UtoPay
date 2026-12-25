package com.u2pay.merchant.domain.calculator

import com.u2pay.merchant.data.model.PaymentFeeConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigDecimal

class PaymentCalculatorTest {

    private val calculator = PaymentCalculator()

    @Test
    fun `customer breakdown calculates 18 percent GST on original cost without platform fee`() {
        val config = PaymentFeeConfig(
            gstPercentage = BigDecimal("18.00"),
            platformFeePercentage = BigDecimal("2.50")
        )

        val breakdown = calculator.calculateCustomerBreakdown(
            originalCost = BigDecimal("1000.00"),
            config = config
        )

        assertEquals(BigDecimal("1000.00"), breakdown.originalCost)
        assertEquals(BigDecimal("180.00"), breakdown.gstAmount)
        // Customer pays Original + GST ONLY (1180.00), never Platform Fee
        assertEquals(BigDecimal("1180.00"), breakdown.totalPayable)
    }

    @Test
    fun `configurable GST percentage updates customer breakdown accurately`() {
        val config = PaymentFeeConfig(
            gstPercentage = BigDecimal("12.00"),
            platformFeePercentage = BigDecimal("3.00")
        )

        val breakdown = calculator.calculateCustomerBreakdown(
            originalCost = BigDecimal("250.50"),
            config = config
        )

        assertEquals(BigDecimal("250.50"), breakdown.originalCost)
        assertEquals(BigDecimal("30.06"), breakdown.gstAmount)
        assertEquals(BigDecimal("280.56"), breakdown.totalPayable)
    }

    @Test
    fun `internal settlement computes platform fee and clamps delay between 4 and 8 hours`() {
        val config = PaymentFeeConfig(
            gstPercentage = BigDecimal("18.00"),
            platformFeePercentage = BigDecimal("2.00"),
            minDeductionDelayHours = 4,
            maxDeductionDelayHours = 8
        )
        val customerBreakdown = calculator.calculateCustomerBreakdown(
            originalCost = BigDecimal("1000.00"),
            config = config
        )

        val settlement = calculator.calculateInternalSettlement(
            transactionId = "TXN-1001",
            merchantId = "merch_01",
            customerBreakdown = customerBreakdown,
            config = config,
            completedAtEpochMs = 1_700_000_000_000L
        )

        assertEquals(BigDecimal("20.00"), settlement.platformFeeAmount)
        assertTrue(settlement.scheduledDelayHours in 4..8)
        assertEquals(BigDecimal("1160.00"), settlement.netMerchantCreditAfterFee)
    }
}
