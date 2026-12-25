import { auth } from '../lib/firebase';
import type {
  AdminOverviewMetrics,
  AmcAdminOverview,
  AmcConfig,
  AmcMandateRecord,
  AmcUserStatusResponse,
  CommissionSlab,
  DisputeRecord,
  DistributorOverviewMetrics,
  FundRequestRecord,
  HierarchyAccountStatus,
  HierarchyUserRecord,
  KycDocumentMeta,
  KycStatus,
  LedgerQueryParams,
  LedgerQueryResponse,
  LedgerTransactionRecord,
  PayUAmcCheckoutPayload,
  RetailerOverviewMetrics,
  ServiceAvailabilityConfig,
  ServiceCategory,
  SystemAuditLogItem,
  UserRole,
} from '../types/wallet';

export interface CreateHierarchyUserInput {
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  role: UserRole;
  parentDistributorId?: string | null;
  commissionTier?: 'STANDARD' | 'SILVER' | 'GOLD' | 'PLATINUM';
  initialBalance?: number;
}

export interface UpdateHierarchyUserInput {
  targetUid: string;
  fullName?: string;
  businessName?: string;
  phone?: string;
  role?: UserRole;
  accountStatus?: HierarchyAccountStatus;
  parentDistributorId?: string | null;
  commissionTier?: 'STANDARD' | 'SILVER' | 'GOLD' | 'PLATINUM';
}

export interface ReviewKycInput {
  targetUid: string;
  decision: 'VERIFIED' | 'REJECTED';
  reviewerNotes: string;
  verifiedDocTypes?: Array<KycDocumentMeta['docType']>;
}

export interface OnboardRetailerInput {
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  handle: string;
  initialFloat?: number;
}

export interface CreateFundRequestInput {
  amount: number;
  referenceNumber: string;
  paymentMode: 'NEFT' | 'RTGS' | 'IMPS' | 'UPI';
  note?: string;
}

export interface SubmitKycInput {
  businessName?: string;
  phone?: string;
  documents: Array<{
    docType: KycDocumentMeta['docType'];
    documentNumberMasked: string;
    fileName: string;
  }>;
}

export interface CreateLedgerRecordInput {
  referenceNumber: string;
  counterparty: string;
  serviceCategory: ServiceCategory;
  grossAmount: number;
  fee?: number;
  description?: string;
}

export interface RbacRepository {
  // Admin
  getAdminOverview(): Promise<AdminOverviewMetrics>;
  listHierarchyUsers(): Promise<HierarchyUserRecord[]>;
  createHierarchyUser(input: CreateHierarchyUserInput): Promise<HierarchyUserRecord>;
  updateHierarchyUser(input: UpdateHierarchyUserInput): Promise<HierarchyUserRecord>;
  reviewKyc(input: ReviewKycInput): Promise<HierarchyUserRecord>;
  getCommissionSlabs(): Promise<CommissionSlab[]>;
  updateCommissionSlabs(slabs: CommissionSlab[]): Promise<CommissionSlab[]>;
  getServiceAvailability(): Promise<ServiceAvailabilityConfig[]>;
  updateServiceAvailability(services: ServiceAvailabilityConfig[]): Promise<ServiceAvailabilityConfig[]>;
  listTopupApprovals(): Promise<FundRequestRecord[]>;
  decideTopupApproval(requestId: string, decision: 'APPROVED' | 'REJECTED', reviewerNotes: string): Promise<FundRequestRecord>;
  listDisputes(): Promise<DisputeRecord[]>;
  resolveDispute(disputeId: string, status: 'IN_REVIEW' | 'RESOLVED' | 'REJECTED', resolutionNotes: string): Promise<DisputeRecord>;

  // Distributor
  getDistributorOverview(): Promise<DistributorOverviewMetrics>;
  listDistributorRetailers(): Promise<{ retailers: HierarchyUserRecord[]; walletBalance: number; businessName: string }>;
  listDistributorFundRequests(): Promise<FundRequestRecord[]>;
  decideFundRequest(requestId: string, decision: 'APPROVED' | 'REJECTED', reviewerNotes: string): Promise<FundRequestRecord>;
  allocateFloat(retailerUid: string, amount: number, note?: string): Promise<{ allocationId: string; referenceId: string; distributorBalance: number; retailerBalance: number }>;
  onboardRetailer(input: OnboardRetailerInput): Promise<{ retailer: HierarchyUserRecord; distributorBalance: number }>;

  // Retailer
  getRetailerOverview(): Promise<RetailerOverviewMetrics>;
  createFundRequest(input: CreateFundRequestInput): Promise<FundRequestRecord>;
  submitKyc(input: SubmitKycInput): Promise<{ kycStatus: KycStatus; kycDocuments: KycDocumentMeta[] }>;

  // Double-Entry Ledger
  queryLedger(params?: LedgerQueryParams): Promise<LedgerQueryResponse>;
  createLedgerEntry(input: CreateLedgerRecordInput): Promise<LedgerTransactionRecord>;
  reverseLedgerEntry(transactionId: string, reason: string): Promise<LedgerTransactionRecord>;

  // Audit Trail
  getAuditLogs(): Promise<SystemAuditLogItem[]>;

  // AMC (Annual Maintenance Charges) & PayU Standing Instructions
  getAmcAdminOverview(): Promise<AmcAdminOverview>;
  updateAmcConfig(input: { enabled: boolean; annualAmount: number; deductionDay: number }): Promise<AmcConfig>;
  runAmcCycle(): Promise<{
    summary: {
      billingCycle: string;
      scheduledDateIst: string;
      noticesSent: number;
      debitedCount: number;
      failedCount: number;
      skippedCount: number;
    };
    config: AmcConfig;
  }>;
  getAmcUserStatus(): Promise<AmcUserStatusResponse>;
  initiateAmcMandate(input: { consentAccepted: boolean; phone?: string }): Promise<PayUAmcCheckoutPayload>;
  revokeAmcMandate(): Promise<AmcMandateRecord>;
}

async function getAuthHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken(forceRefresh);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit, retried = false): Promise<T> {
  const headers = await getAuthHeaders(retried);
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...headers,
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401 && !retried && auth.currentUser) {
    return requestJson<T>(url, init, true);
  }

  const payload = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) {
    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return payload as T;
}

class RestRbacRepository implements RbacRepository {
  async getAdminOverview(): Promise<AdminOverviewMetrics> {
    const data = await requestJson<{ overview: AdminOverviewMetrics }>('/api/rbac/admin/analytics');
    return data.overview;
  }

  async listHierarchyUsers(): Promise<HierarchyUserRecord[]> {
    const data = await requestJson<{ users: HierarchyUserRecord[] }>('/api/rbac/admin/users');
    return data.users || [];
  }

  async createHierarchyUser(input: CreateHierarchyUserInput): Promise<HierarchyUserRecord> {
    const data = await requestJson<{ user: HierarchyUserRecord }>('/api/rbac/admin/users', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.user;
  }

  async updateHierarchyUser(input: UpdateHierarchyUserInput): Promise<HierarchyUserRecord> {
    const data = await requestJson<{ updatedUser: HierarchyUserRecord }>('/api/rbac/admin/update-user', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.updatedUser;
  }

  async reviewKyc(input: ReviewKycInput): Promise<HierarchyUserRecord> {
    const data = await requestJson<{ user: HierarchyUserRecord }>('/api/rbac/admin/kyc/review', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.user;
  }

  async getCommissionSlabs(): Promise<CommissionSlab[]> {
    const data = await requestJson<{ slabs: CommissionSlab[] }>('/api/rbac/admin/commission-slabs');
    return data.slabs || [];
  }

  async updateCommissionSlabs(slabs: CommissionSlab[]): Promise<CommissionSlab[]> {
    const data = await requestJson<{ slabs: CommissionSlab[] }>('/api/rbac/admin/commission-slabs', {
      method: 'PUT',
      body: JSON.stringify({ slabs }),
    });
    return data.slabs || [];
  }

  async getServiceAvailability(): Promise<ServiceAvailabilityConfig[]> {
    const data = await requestJson<{ services: ServiceAvailabilityConfig[] }>('/api/rbac/admin/service-availability');
    return data.services || [];
  }

  async updateServiceAvailability(services: ServiceAvailabilityConfig[]): Promise<ServiceAvailabilityConfig[]> {
    const data = await requestJson<{ services: ServiceAvailabilityConfig[] }>('/api/rbac/admin/service-availability', {
      method: 'PUT',
      body: JSON.stringify({ services }),
    });
    return data.services || [];
  }

  async listTopupApprovals(): Promise<FundRequestRecord[]> {
    const data = await requestJson<{ requests: FundRequestRecord[] }>('/api/rbac/admin/topup-approvals');
    return data.requests || [];
  }

  async decideTopupApproval(
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewerNotes: string
  ): Promise<FundRequestRecord> {
    const data = await requestJson<{ request: FundRequestRecord }>(
      `/api/rbac/admin/topup-approvals/${encodeURIComponent(requestId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, reviewerNotes }),
      }
    );
    return data.request;
  }

  async listDisputes(): Promise<DisputeRecord[]> {
    const data = await requestJson<{ disputes: DisputeRecord[] }>('/api/rbac/admin/disputes');
    return data.disputes || [];
  }

  async resolveDispute(
    disputeId: string,
    status: 'IN_REVIEW' | 'RESOLVED' | 'REJECTED',
    resolutionNotes: string
  ): Promise<DisputeRecord> {
    const data = await requestJson<{ dispute: DisputeRecord }>(
      `/api/rbac/admin/disputes/${encodeURIComponent(disputeId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ status, resolutionNotes }),
      }
    );
    return data.dispute;
  }

  async getDistributorOverview(): Promise<DistributorOverviewMetrics> {
    const data = await requestJson<{ overview: DistributorOverviewMetrics }>('/api/rbac/distributor/overview');
    return data.overview;
  }

  async listDistributorRetailers(): Promise<{ retailers: HierarchyUserRecord[]; walletBalance: number; businessName: string }> {
    const data = await requestJson<{
      retailers: HierarchyUserRecord[];
      distributorBalance: number;
      distributorBusiness: string;
    }>('/api/rbac/distributor/retailers');
    return {
      retailers: data.retailers || [],
      walletBalance: data.distributorBalance || 0,
      businessName: data.distributorBusiness || '',
    };
  }

  async listDistributorFundRequests(): Promise<FundRequestRecord[]> {
    const data = await requestJson<{ requests: FundRequestRecord[] }>('/api/rbac/distributor/fund-requests');
    return data.requests || [];
  }

  async decideFundRequest(
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewerNotes: string
  ): Promise<FundRequestRecord> {
    const data = await requestJson<{ request: FundRequestRecord }>(
      `/api/rbac/distributor/fund-requests/${encodeURIComponent(requestId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, reviewerNotes }),
      }
    );
    return data.request;
  }

  async allocateFloat(
    retailerUid: string,
    amount: number,
    note?: string
  ): Promise<{ allocationId: string; referenceId: string; distributorBalance: number; retailerBalance: number }> {
    const data = await requestJson<{
      allocation: { allocationId: string; referenceId: string };
      distributorBalance: number;
      retailerBalance: number;
    }>('/api/rbac/distributor/allocate-float', {
      method: 'POST',
      body: JSON.stringify({ retailerUid, amount, note }),
    });
    return {
      allocationId: data.allocation.allocationId,
      referenceId: data.allocation.referenceId,
      distributorBalance: data.distributorBalance,
      retailerBalance: data.retailerBalance,
    };
  }

  async onboardRetailer(
    input: OnboardRetailerInput
  ): Promise<{ retailer: HierarchyUserRecord; distributorBalance: number }> {
    const data = await requestJson<{
      retailer: HierarchyUserRecord;
      distributorBalance: number;
    }>('/api/rbac/distributor/onboard-retailer', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data;
  }

  async getRetailerOverview(): Promise<RetailerOverviewMetrics> {
    const data = await requestJson<{ overview: RetailerOverviewMetrics }>('/api/rbac/retailer/overview');
    return data.overview;
  }

  async createFundRequest(input: CreateFundRequestInput): Promise<FundRequestRecord> {
    const data = await requestJson<{ request: FundRequestRecord }>('/api/rbac/retailer/fund-requests', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.request;
  }

  async submitKyc(input: SubmitKycInput): Promise<{ kycStatus: KycStatus; kycDocuments: KycDocumentMeta[] }> {
    const data = await requestJson<{ kycStatus: KycStatus; kycDocuments: KycDocumentMeta[] }>(
      '/api/rbac/retailer/kyc/submit',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    return data;
  }

  async queryLedger(params: LedgerQueryParams = {}): Promise<LedgerQueryResponse> {
    const qs = new URLSearchParams();
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
    if (params.dateTo) qs.set('dateTo', params.dateTo);
    if (params.status && params.status !== 'ALL') qs.set('status', params.status);
    if (params.role && params.role !== 'ALL') qs.set('role', params.role);
    if (params.serviceCategory && params.serviceCategory !== 'ALL') {
      qs.set('serviceCategory', params.serviceCategory);
    }
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.sortDir) qs.set('sortDir', params.sortDir);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));

    const queryString = qs.toString();
    return requestJson<LedgerQueryResponse>(
      `/api/ledger/transactions${queryString ? `?${queryString}` : ''}`
    );
  }

  async createLedgerEntry(input: CreateLedgerRecordInput): Promise<LedgerTransactionRecord> {
    const data = await requestJson<{ transaction: LedgerTransactionRecord }>('/api/ledger/transactions', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.transaction;
  }

  async reverseLedgerEntry(transactionId: string, reason: string): Promise<LedgerTransactionRecord> {
    const data = await requestJson<{ transaction: LedgerTransactionRecord }>(
      `/api/ledger/transactions/${encodeURIComponent(transactionId)}/reverse`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    );
    return data.transaction;
  }

  async getAuditLogs(): Promise<SystemAuditLogItem[]> {
    const data = await requestJson<{ logs: SystemAuditLogItem[] }>('/api/rbac/audit-logs');
    return data.logs || [];
  }

  async getAmcAdminOverview(): Promise<AmcAdminOverview> {
    return requestJson<AmcAdminOverview>('/api/amc/admin/overview');
  }

  async updateAmcConfig(input: {
    enabled: boolean;
    annualAmount: number;
    deductionDay: number;
  }): Promise<AmcConfig> {
    const data = await requestJson<{ config: AmcConfig }>('/api/amc/admin/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
    return data.config;
  }

  async runAmcCycle(): Promise<{
    summary: {
      billingCycle: string;
      scheduledDateIst: string;
      noticesSent: number;
      debitedCount: number;
      failedCount: number;
      skippedCount: number;
    };
    config: AmcConfig;
  }> {
    return requestJson('/api/amc/admin/run-cycle', { method: 'POST' });
  }

  async getAmcUserStatus(): Promise<AmcUserStatusResponse> {
    return requestJson<AmcUserStatusResponse>('/api/amc/user/status');
  }

  async initiateAmcMandate(input: {
    consentAccepted: boolean;
    phone?: string;
  }): Promise<PayUAmcCheckoutPayload> {
    return requestJson<PayUAmcCheckoutPayload>('/api/amc/mandate/initiate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async revokeAmcMandate(): Promise<AmcMandateRecord> {
    const data = await requestJson<{ mandate: AmcMandateRecord }>('/api/amc/mandate/revoke', {
      method: 'POST',
    });
    return data.mandate;
  }
}

export const rbacRepository: RbacRepository = new RestRbacRepository();
