package com.u2pay.merchant.amc

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT

/**
 * Retrofit service for U2Pay AMC configuration, PayU Standing Instruction
 * mandate authorization, transparent user history, and monthly cycle triggers.
 */
interface AmcApiService {

    @GET("api/amc/admin/overview")
    suspend fun getAdminOverview(
        @Header("Authorization") bearerToken: String
    ): AmcAdminOverviewResponse

    @PUT("api/amc/admin/config")
    suspend fun updateAdminConfig(
        @Header("Authorization") bearerToken: String,
        @Body request: UpdateAmcConfigRequest
    ): UpdateAmcConfigResponse

    @POST("api/amc/admin/run-cycle")
    suspend fun runDueCycle(
        @Header("Authorization") bearerToken: String
    ): RunAmcCycleResponse

    @GET("api/amc/user/status")
    suspend fun getUserStatus(
        @Header("Authorization") bearerToken: String
    ): AmcUserStatusResponse

    @POST("api/amc/mandate/initiate")
    suspend fun initiateMandate(
        @Header("Authorization") bearerToken: String,
        @Body request: InitiateAmcMandateRequest
    ): PayUAmcCheckoutPayload

    @POST("api/amc/mandate/revoke")
    suspend fun revokeMandate(
        @Header("Authorization") bearerToken: String
    ): RevokeAmcMandateResponse
}
