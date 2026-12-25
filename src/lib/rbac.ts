import type {
  AdminPlatformStats,
  AdminUserListItem,
  CommissionRecordItem,
  FloatAllocationRecord,
  RetailerDownlineItem,
  SystemAuditLogItem,
  UserAccountStatus,
  UserRole,
} from '../types/wallet.ts';

export async function fetchRbacProfile(token: string) {
  const res = await fetch('/api/rbac/profile', {
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({} as Record<string, unknown>));
    throw new Error(
      typeof err.error === 'string' ? err.error : 'Failed to load RBAC profile'
    );
  }
  return res.json() as Promise<{
    profile: {
      uid: string;
      email: string;
      phone?: string;
      displayName: string;
      handle: string;
      role: UserRole;
      status: UserAccountStatus;
      balance: number;
      businessName?: string;
      distributorId?: string;
      distributorName?: string;
    };
    adminVerified?: boolean;
    adminRestrictionActive?: boolean;
    permissions: Record<string, boolean>;
  }>;
}

export async function setRbacRole(
  token: string,
  role: UserRole,
  businessName?: string
) {
  const res = await fetch('/api/rbac/set-role', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role, businessName }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to switch role');
  }
  return res.json();
}

export async function updateRbacPhone(token: string, phone: string) {
  const res = await fetch('/api/rbac/profile/phone', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ phone }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({} as Record<string, unknown>));
    throw new Error(
      typeof err.error === 'string' ? err.error : 'Failed to save phone number'
    );
  }
  return res.json() as Promise<{
    success: boolean;
    phone: string;
  }>;
}

export async function fetchAdminUsers(token: string) {
  const res = await fetch('/api/rbac/admin/users', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load users');
  return res.json() as Promise<{ users: AdminUserListItem[] }>;
}

export async function updateAdminUser(
  token: string,
  payload: {
    targetUid: string;
    role?: UserRole;
    status?: UserAccountStatus;
    businessName?: string;
    distributorId?: string;
  }
) {
  const res = await fetch('/api/rbac/admin/update-user', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to update user');
  }
  return res.json();
}

export async function fetchAdminAnalytics(token: string) {
  const res = await fetch('/api/rbac/admin/analytics', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load analytics');
  return res.json() as Promise<{ stats: AdminPlatformStats }>;
}

export async function fetchDistributorRetailers(token: string) {
  const res = await fetch('/api/rbac/distributor/retailers', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load distributor retailers');
  return res.json() as Promise<{
    retailers: RetailerDownlineItem[];
    distributorBalance: number;
    distributorBusiness: string;
  }>;
}

export async function allocateDistributorFloat(
  token: string,
  retailerUid: string,
  amount: number,
  note?: string
) {
  const res = await fetch('/api/rbac/distributor/allocate-float', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ retailerUid, amount, note }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to allocate float');
  }
  return res.json() as Promise<{
    success: boolean;
    allocation: FloatAllocationRecord;
    distributorBalance: number;
    retailerBalance: number;
  }>;
}

export async function onboardRetailer(
  token: string,
  payload: {
    retailerName: string;
    businessName: string;
    handle: string;
    phone: string;
    initialFloat?: number;
  }
) {
  const res = await fetch('/api/rbac/distributor/onboard-retailer', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to onboard retailer');
  }
  return res.json() as Promise<{
    success: boolean;
    retailer: RetailerDownlineItem;
    distributorBalance: number;
  }>;
}

export async function fetchCommissions(token: string) {
  const res = await fetch('/api/rbac/commissions', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load commissions');
  return res.json() as Promise<{
    commissions: CommissionRecordItem[];
    totalEarned: number;
    role: UserRole;
  }>;
}

export async function recordCommission(
  token: string,
  payload: {
    serviceType: 'bbps' | 'recharge' | 'transfer' | 'fee';
    referenceId: string;
    billerOrService: string;
    transactionAmount: number;
  }
) {
  const res = await fetch('/api/rbac/record-commission', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  return res.json() as Promise<{
    success: boolean;
    retailerCommission: CommissionRecordItem;
    distributorCommission: CommissionRecordItem | null;
    newBalance: number;
  }>;
}

export async function fetchAuditLogs(token: string) {
  const res = await fetch('/api/rbac/audit-logs', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to load audit logs');
  return res.json() as Promise<{ logs: SystemAuditLogItem[] }>;
}

export async function signoutRbac(token: string) {
  const res = await fetch('/api/rbac/signout', {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ revokeAdmin: true }),
  });
  if (!res.ok) {
    throw new Error('Failed to terminate server session and revoke admin privilege');
  }
  return res.json() as Promise<{
    success: boolean;
    sessionTerminated: boolean;
    adminPrivilegeRevoked: boolean;
    cookiesRevoked: string[];
  }>;
}

