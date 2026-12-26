export type AppTheme = 'bright' | 'black' | 'special';

export type CurrencyCode = 'INR' | 'USD' | 'EUR';

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  locale: string;
  label: string;
}

export type UserRole = 'admin' | 'distributor' | 'retailer' | 'user';

export type UserAccountStatus = 'active' | 'suspended' | 'pending';

export type PromoStatus = 'none' | 'active' | 'deducted';

export interface UserProfile {
  uid: string;
  displayName: string;
  firstName: string;
  email: string;
  photoURL?: string;
  handle: string;
  phone?: string;
  initials: string;
  role: UserRole;
  status: UserAccountStatus;
  roleSelected?: boolean;
  businessName?: string;
  distributorId?: string;
  distributorName?: string;
  promoBalance?: number;
  promoId?: string;
  promoStatus?: PromoStatus;
  promoExpiresAtMs?: number;
}

export type ActiveModal =
  | null
  | 'add_money'
  | 'p2p'
  | 'recharge'
  | 'bills'
  | 'qr'
  | 'my_qr'
  | 'travel'
  | 'requests'
  | 'fees'
  | 'history'
  | 'contact'
  | 'community_pocket'
  | 'saved_items'
  | 'share_app'
  | 'install_app'
  | 'feedback'
  | 'allocate_float'
  | 'onboard_retailer'
  | 'commission_ledger'
  | 'user_management';

export type WalletActionType =
  | 'topup'
  | 'transfer_out'
  | 'transfer_in'
  | 'recharge'
  | 'bill'
  | 'qr'
  | 'travel'
  | 'fee'
  | 'request_sent'
  | 'request_paid'
  | 'promo_credit'
  | 'promo_deduction'
  | 'community_contribute'
  | 'community_spend';

export interface CommunityPocket {
  pocketId: string;
  name: string;
  description?: string;
  inviteCode: string;
  creatorUid: string;
  creatorName: string;
  balance: number;
  totalContributed: number;
  totalSpent: number;
  memberUids: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CommunityPocketMember {
  pocketId: string;
  uid: string;
  displayName: string;
  initials: string;
  role: 'owner' | 'member';
  contributedTotal: number;
  spentTotal: number;
  joinedAt: string;
  updatedAt: string;
}

export interface CommunityPocketEntry {
  entryId: string;
  pocketId: string;
  actorUid: string;
  actorName: string;
  actorInitials: string;
  type: 'contribute' | 'spend';
  amount: number;
  purpose: string;
  balanceAfter: number;
  createdAt: string;
}

export type SavedItemCategory = 'payee' | 'biller' | 'recharge' | 'shortcut';

export interface SavedItemRecord {
  itemId: string;
  ownerId: string;
  title: string;
  category: SavedItemCategory;
  target: string;
  subtitle?: string;
  amount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AppFeedbackRecord {
  feedbackId: string;
  ownerId: string;
  rating: number;
  comment?: string;
  createdAt: string;
}

export type ReceiptStatus = 'Completed' | 'Success' | 'Pending' | 'Failed' | 'Sent' | 'Paid';

export interface ReceiptRecord {
  id: string;
  referenceId: string;
  type: WalletActionType;
  title: string;
  counterparty: string;
  subtitle: string;
  amount: number;
  direction: 'credit' | 'debit' | 'info';
  timestamp: string;
  status: ReceiptStatus;
  paymentMethod?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  meta?: Array<{ label: string; value: string }>;
  tableName?: TransactionTableName;
  reevaluateAtMs?: number;
  reevaluatedAtMs?: number;
  technicalErrorCode?: string;
  refunded?: boolean;
}

export type TransactionTableName =
  | 'rental_transactions'
  | 'wallet_transactions'
  | 'mobile_recharges'
  | 'bill_payments';

export type PublicTransactionTableName = Exclude<
  TransactionTableName,
  'rental_transactions'
>;

export interface TableTransactionRecord {
  id: string;
  transactionId: string;
  ownerId: string;
  ownerRole?: UserRole;
  tableName: TransactionTableName;
  referenceId: string;
  type: WalletActionType | 'rental';
  title: string;
  counterparty: string;
  subtitle: string;
  amount: number;
  direction: 'credit' | 'debit' | 'info';
  status: ReceiptStatus;
  paymentMethod?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  // Optional domain-specific columns per table
  mobileNumber?: string;
  operator?: string;
  circle?: string;
  planLabel?: string;
  reevaluateAtMs?: number;
  reevaluatedAtMs?: number;
  technicalErrorCode?: string;
  refunded?: boolean;
  billerName?: string;
  billerId?: string;
  consumerId?: string;
  billNumber?: string;
  propertyName?: string;
  tenantName?: string;
  leasePeriod?: string;
  createdAt: string;
}

export interface TransactionHistoryResponse {
  role: UserRole;
  availableTables: TransactionTableName[];
  transactions: TableTransactionRecord[];
  tables: {
    wallet_transactions: TableTransactionRecord[];
    mobile_recharges: TableTransactionRecord[];
    bill_payments: TableTransactionRecord[];
    rental_transactions?: TableTransactionRecord[];
  };
  counts: {
    wallet_transactions: number;
    mobile_recharges: number;
    bill_payments: number;
    rental_transactions?: number;
  };
}

export interface ContactPerson {
  id: string;
  name: string;
  initials: string;
  handle: string;
  phone: string;
  recipientUid?: string;
  source: 'synced' | 'recent';
  updatedAt?: string;
  avatarBg: string;
  avatarText: string;
}

export interface WalletDirectoryProfile {
  uid: string;
  handle: string;
  handleKey: string;
  displayName: string;
  initials: string;
  photoURL?: string;
  phone?: string;
}

export interface ParsedPersonalQr {
  uid?: string;
  handle: string;
  name?: string;
  amount?: number;
  note?: string;
  raw: string;
}

export type RechargeCategory = 'Popular' | 'Data' | 'Unlimited';

export interface RechargePlan {
  id: string;
  category: RechargeCategory;
  price: number;
  data: string;
  validity: string;
  calls: string;
  highlight?: string;
}

export interface OperatorInfo {
  name: string;
  circle: string;
  shortCode: string;
  accentColor: string;
}

export type UtilityCategoryId =
  | 'electricity'
  | 'water'
  | 'gas'
  | 'broadband'
  | 'dth'
  | 'postpaid';

export interface UtilityBiller {
  id: string;
  category: UtilityCategoryId;
  name: string;
  region: string;
  idLabel: string;
  idPlaceholder: string;
  sampleId: string;
  defaultAmount: number;
  dueDaysFromNow: number;
}

export type LocationSource = 'gps' | 'ip' | 'manual';

export interface IndianCityOption {
  city: string;
  state: string;
  regionLabel: string;
  lat: number;
  lng: number;
  popular?: boolean;
}

export interface DetectedLocation {
  city: string;
  state: string;
  regionLabel?: string;
  country: string;
  lat?: number;
  lng?: number;
  source: LocationSource;
  note?: string;
  updatedAt: string;
}

export type BillerCoverageScope = 'city' | 'state' | 'regional' | 'national';

export type BillerMatchTier =
  | 'local_city'
  | 'state'
  | 'regional'
  | 'national'
  | 'other_region';

export interface BbpsBiller extends UtilityBiller {
  bbpsBillerId: string;
  idPattern: string;
  idHint: string;
  supportsBillFetch: boolean;
  coverage: string;
  coverageScope?: BillerCoverageScope;
  cities?: string[];
  states?: string[];
}

export interface RankedBbpsBiller extends BbpsBiller {
  matchTier: BillerMatchTier;
  matchScore: number;
  matchLabel: string;
}

export type BbpsServiceMode = 'live' | 'unconfigured';

export type BbpsResolutionLevel =
  | 'city'
  | 'state_discom'
  | 'national'
  | 'search';

export interface BbpsFetchedBill {
  mode: 'live';
  fetchRefId: string;
  fetchToken: string;
  billerId: string;
  bbpsBillerId: string;
  billerName: string;
  category: UtilityCategoryId;
  consumerId: string;
  customerName: string;
  billNumber: string;
  billPeriod: string;
  billDate: string;
  dueDate: string;
  amount: number;
  lateFee: number;
  totalPayable: number;
  expiresAt: string;
}

export interface QrMerchant {
  id: string;
  name: string;
  handle: string;
  category: string;
  location: string;
  initials: string;
  suggestedAmount?: number;
}

export type TravelTab = 'flights' | 'trains' | 'buses' | 'hotels';

export interface TravelOption {
  id: string;
  type: TravelTab;
  provider: string;
  code: string;
  origin: string;
  destination: string;
  departTime: string;
  arriveTime: string;
  duration: string;
  detail: string;
  price: number;
}

export interface PaymentRequestItem {
  id: string;
  direction: 'incoming' | 'outgoing';
  name: string;
  initials: string;
  handle: string;
  amount: number;
  reason: string;
  date: string;
  status: 'pending' | 'paid' | 'declined';
  reminded?: boolean;
}

export type FeeCategoryId = 'education' | 'society' | 'municipal';

export interface FeeInstitution {
  id: string;
  category: FeeCategoryId;
  name: string;
  city: string;
  idLabel: string;
  idPlaceholder: string;
  sampleId: string;
  defaultAmount: number;
  termLabel: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'error' | 'info';
}

export interface RetailerDownlineItem {
  retailerUid: string;
  retailerName: string;
  businessName: string;
  handle: string;
  phone: string;
  status: 'active' | 'suspended';
  floatBalance: number;
  todaySales: number;
  assignedAt: string;
}

export interface FloatAllocationRecord {
  allocationId: string;
  distributorUid: string;
  distributorName: string;
  retailerUid: string;
  retailerName: string;
  amount: number;
  referenceId: string;
  status: 'Completed' | 'Failed' | 'Pending';
  note?: string;
  createdAt: string;
}

export interface CommissionRecordItem {
  id: string;
  ownerId: string;
  role: 'distributor' | 'retailer';
  serviceType: 'bbps' | 'recharge' | 'transfer' | 'fee';
  referenceId: string;
  billerOrService: string;
  transactionAmount: number;
  commissionAmount: number;
  ratePercent: number;
  createdAt: string;
}

export interface SystemAuditLogItem {
  logId: string;
  actorUid: string;
  actorEmail?: string;
  actorRole: UserRole | 'system';
  actionType: string;
  targetUid?: string;
  details: string;
  timestamp: string;
}

export interface AdminUserListItem {
  uid: string;
  displayName: string;
  email: string;
  handle: string;
  role: UserRole;
  status: UserAccountStatus;
  balance: number;
  businessName?: string;
  distributorId?: string;
  distributorName?: string;
  updatedAt: string;
}

export interface AdminPlatformStats {
  totalRetailers: number;
  totalDistributors: number;
  totalAdmins: number;
  totalFloatCirculating: number;
  totalVolumeToday: number;
  totalCommissionsToday: number;
  bbpsCountToday: number;
  rechargeCountToday: number;
}

// =========================================================================
// --- Production RBAC, Hierarchy, KYC & Double-Entry Ledger Schemas ---
// =========================================================================

export type KycStatus = 'NOT_SUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';

export type HierarchyAccountStatus = 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';

export type LedgerStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'REVERSED';

export type SettlementStatus =
  | 'UNSETTLED'
  | 'PENDING'
  | 'SETTLED'
  | 'FAILED';

export type ServiceCategory =
  | 'WALLET'
  | 'TRANSFER'
  | 'QR'
  | 'RECHARGE'
  | 'BBPS'
  | 'TRAVEL'
  | 'FEE'
  | 'RENTAL'
  | 'FLOAT';

export interface LedgerStatusEvent {
  status: LedgerStatus;
  note: string;
  actorRole: UserRole | 'system';
  timestamp: string;
}

export interface CommissionSplit {
  admin: number;
  distributor: number;
  retailer: number;
}

export interface LedgerTransactionRecord {
  transactionId: string;
  referenceNumber: string; // UTR / RRN / Gateway ref
  createdAt: string;
  updatedAt: string;
  initiatorId: string;
  initiatorName: string;
  initiatorRole: UserRole;
  counterparty: string;
  serviceCategory: ServiceCategory;
  grossAmount: number;
  fee: number;
  commission: number;
  commissionSplit: CommissionSplit;
  netAmount: number;
  status: LedgerStatus;
  settlementStatus: SettlementStatus;
  description?: string;
  statusTimeline: LedgerStatusEvent[];
  flagged?: boolean;
  flagReason?: string;
}

export interface LedgerQueryParams {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: LedgerStatus | 'ALL';
  role?: UserRole | 'ALL';
  serviceCategory?: ServiceCategory | 'ALL';
  sortBy?: 'createdAt' | 'grossAmount' | 'status';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface LedgerQueryResponse {
  items: LedgerTransactionRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  role: UserRole;
}

export interface KycDocumentMeta {
  docType: 'PAN' | 'AADHAAR' | 'GST' | 'SHOP_ACT' | 'BANK_PROOF';
  documentNumberMasked: string;
  fileName: string;
  uploadedAt: string;
  verified: boolean;
}

export interface HierarchyUserRecord {
  userId: string;
  fullName: string;
  businessName: string;
  handle: string;
  role: UserRole;
  parentDistributorId: string | null;
  parentDistributorName?: string | null;
  phone: string;
  email: string;
  kycStatus: KycStatus;
  kycDocuments: KycDocumentMeta[];
  kycReviewerNotes?: string;
  kycReviewedAt?: string;
  accountStatus: HierarchyAccountStatus;
  walletBalance: number;
  commissionTier: 'STANDARD' | 'SILVER' | 'GOLD' | 'PLATINUM';
  createdAt: string;
  lastLoginAt: string | null;
}

export interface CommissionSlab {
  slabId: string;
  serviceCategory: Exclude<ServiceCategory, 'RENTAL' | 'FLOAT'>;
  label: string;
  mode: 'PERCENT' | 'FLAT';
  adminShare: number;
  distributorShare: number;
  retailerShare: number;
  updatedAt: string;
}

export interface ServiceAvailabilityConfig {
  serviceKey: 'bbps' | 'recharge' | 'p2p' | 'qr' | 'fees' | 'travel' | 'topup';
  label: string;
  enabled: boolean;
  maintenanceMessage?: string;
  updatedAt: string;
}

export interface FundRequestRecord {
  requestId: string;
  retailerId: string;
  retailerName: string;
  businessName: string;
  distributorId: string | null;
  amount: number;
  referenceNumber: string;
  paymentMode: 'NEFT' | 'RTGS' | 'IMPS' | 'UPI';
  note?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewerNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DisputeRecord {
  disputeId: string;
  transactionId: string;
  referenceNumber: string;
  raisedByUid: string;
  raisedByName: string;
  reason: string;
  amount: number;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'REJECTED';
  resolutionNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOverviewMetrics {
  totalTransactionVolume: number;
  netRevenueCommission: number;
  activeDistributors: number;
  activeRetailers: number;
  pendingKycApprovals: number;
  openDisputesSettlements: number;
  totalFloatCirculating: number;
  recentOnboardingRequests: HierarchyUserRecord[];
  flaggedTransactions: LedgerTransactionRecord[];
  pendingTopupApprovals: FundRequestRecord[];
}

export interface TerritoryTrendPoint {
  dateLabel: string;
  dateKey: string;
  volume: number;
  count: number;
}

export interface DistributorOverviewMetrics {
  walletBalance: number;
  totalRetailersManaged: number;
  activeRetailers: number;
  dailyNetworkVolume: number;
  commissionEarned: number;
  pendingFundRequests: number;
  totalDownlineFloat: number;
  territoryTrends: TerritoryTrendPoint[];
  retailers: HierarchyUserRecord[];
  fundRequests: FundRequestRecord[];
}

export interface RetailerOverviewMetrics {
  availableWalletBalance: number;
  todayTransactionsCount: number;
  todayTransactionsVolume: number;
  todayCommission: number;
  failedOrPendingCount: number;
  totalCommissionEarned: number;
  totalDispatchedVolume: number;
  lowBalanceThreshold: number;
  isLowBalance: boolean;
  kycStatus: KycStatus;
  parentDistributorName: string | null;
  recentTransactions: LedgerTransactionRecord[];
  pendingActionTransactions: LedgerTransactionRecord[];
}

export type AmcMandateStatus =
  | 'NOT_AUTHORIZED'
  | 'PENDING_AUTH'
  | 'ACTIVE'
  | 'REVOKED'
  | 'FAILED';

export type AmcDeductionStatus =
  | 'PRE_DEBIT_NOTIFIED'
  | 'INITIATED'
  | 'SUCCESS'
  | 'FAILED'
  | 'SKIPPED_NO_MANDATE'
  | 'SKIPPED_GATEWAY_UNCONFIGURED';

export interface AmcConfig {
  enabled: boolean;
  annualAmount: number;
  monthlyAmount: number;
  deductionDay: number;
  preDebitNoticeHours: number;
  currency: 'INR';
  payuEnvironment: 'test' | 'production';
  payuConfigured: boolean;
  nextBillingDateIst: string | null;
  updatedAt: string;
  updatedByUid: string | null;
  updatedByEmail: string | null;
}

export interface AmcMandateRecord {
  mandateId: string;
  userUid: string;
  userName: string;
  userEmail: string;
  userRole: UserRole;
  status: AmcMandateStatus;
  payuEnvironment: 'test' | 'production';
  authTxnid: string;
  authMihpayid?: string;
  maxMonthlyAmount: number;
  billingCycle: 'MONTHLY';
  deductionDay: number;
  consentAcceptedAt: string;
  activatedAt?: string;
  revokedAt?: string;
  lastError?: string;
  updatedAt: string;
}

export interface AmcDeductionRecord {
  deductionId: string;
  billingCycle: string;
  scheduledDateIst: string;
  userUid: string;
  userName: string;
  userEmail: string;
  mandateId?: string;
  annualAmountSnapshot: number;
  monthlyAmount: number;
  currency: 'INR';
  status: AmcDeductionStatus;
  payuTxnid?: string;
  payuMihpayid?: string;
  payuBankRef?: string;
  ledgerTransactionId?: string;
  notificationSentAt?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmcNotificationRecord {
  notificationId: string;
  userUid: string;
  type: 'PRE_DEBIT_NOTICE' | 'DEBIT_SUCCESS' | 'DEBIT_FAILED' | 'MANDATE_ACTIVE' | 'MANDATE_REVOKED';
  title: string;
  message: string;
  amount?: number;
  billingCycle?: string;
  scheduledDateIst?: string;
  deductionId?: string;
  createdAt: string;
}

export interface AmcAdminOverview {
  config: AmcConfig;
  stats: {
    activeMandates: number;
    pendingMandates: number;
    totalCollected: number;
    successfulDeductions: number;
    failedDeductions: number;
    pendingNotices: number;
  };
  mandates: AmcMandateRecord[];
  deductions: AmcDeductionRecord[];
  recentNotifications: AmcNotificationRecord[];
}

export interface AmcUserStatusResponse {
  config: AmcConfig;
  mandate: AmcMandateRecord | null;
  deductions: AmcDeductionRecord[];
  notifications: AmcNotificationRecord[];
}

export interface PayUAmcCheckoutPayload {
  actionUrl: string;
  environment: 'test' | 'production';
  mandateId: string;
  txnid: string;
  fields: Record<string, string>;
}
