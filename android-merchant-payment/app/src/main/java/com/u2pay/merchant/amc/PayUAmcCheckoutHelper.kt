package com.u2pay.merchant.amc

import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * Helper for launching PayU Standing Instruction (SI) mandate authorization
 * using **server-signed** parameters returned by `POST /api/amc/mandate/initiate`.
 *
 * Security notes:
 * - Never embed `PAYU_MERCHANT_SALT` inside the Android APK or compute hashes on-device.
 * - Both `test` (`https://test.payu.in/_payment`) and `production`
 *   (`https://secure.payu.in/_payment`) endpoints are selected by the backend `PAYU_ENV`.
 * - For native PayU CheckoutPro SDK integration, pass `payload.fields["key"]`, `txnid`,
 *   `amount`, `productinfo`, `surl`, `furl`, `si`, `si_details`, and `hash` directly to
 *   `PayUPaymentParams.Builder` / `PayUCheckoutPro`.
 */
object PayUAmcCheckoutHelper {

    private val ALLOWED_PAYU_HOSTS = setOf(
        "test.payu.in",
        "secure.payu.in"
    )

    /**
     * Validates that the backend checkout URL belongs strictly to an official PayU host.
     */
    fun isTrustedPayUCheckoutUrl(url: String): Boolean {
        return try {
            val uri = java.net.URI(url)
            uri.scheme.equals("https", ignoreCase = true) &&
                ALLOWED_PAYU_HOSTS.contains(uri.host?.lowercase())
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Encodes the server-signed fields into an `application/x-www-form-urlencoded` body
     * suitable for `WebView.postUrl(payload.actionUrl, bodyBytes)` inside an isolated
     * checkout screen with JS restricted and redirect host checking enabled.
     */
    fun buildFormPostBody(payload: PayUAmcCheckoutPayload): ByteArray {
        require(isTrustedPayUCheckoutUrl(payload.actionUrl)) {
            "Untrusted PayU checkout URL rejected: ${payload.actionUrl}"
        }
        val encoded = payload.fields.entries.joinToString("&") { (key, value) ->
            "${urlEncode(key)}=${urlEncode(value)}"
        }
        return encoded.toByteArray(StandardCharsets.UTF_8)
    }

    /**
     * Maps the server-signed payload to a clean parameter bundle for the official
     * PayU CheckoutPro Android SDK without storing secrets on device.
     */
    fun toSdkParams(payload: PayUAmcCheckoutPayload): Map<String, String> {
        require(isTrustedPayUCheckoutUrl(payload.actionUrl)) {
            "Untrusted PayU checkout URL rejected."
        }
        return payload.fields.toMap() + mapOf(
            "environment" to payload.environment,
            "isProduction" to (payload.environment == "production").toString()
        )
    }

    private fun urlEncode(value: String): String {
        return URLEncoder.encode(value, StandardCharsets.UTF_8.name())
    }
}
