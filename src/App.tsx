import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Droplets,
  Flame,
  GraduationCap,
  HandCoins,
  Menu,
  Plane,
  QrCode,
  ScanLine,
  SendHorizontal,
  Smartphone,
  Tv,
  Wifi,
  Zap,
} from 'lucide-react';
import { AddMoneySheet, type TopUpOutcomePayload } from './components/AddMoneySheet';
import { AdminPortal } from './components/AdminPortal';
import { AuthGate } from './components/AuthGate';
import { CommunityPocketModal } from './components/CommunityPocketModal';
import { ContactSupport } from './components/ContactSupport';
import { DistributorHub } from './components/DistributorHub';
import { FeedbackModal } from './components/FeedbackModal';
import { FeePayments } from './components/FeePayments';
import { FlipCard } from './components/FlipCard';
import { LocationPickerSheet } from './components/LocationPickerSheet';
import { MobileRechargeModal } from './components/MobileRechargeModal';
import { MyQrSheet } from './components/MyQrSheet';
import { P2PTransfer } from './components/P2PTransfer';
import { PaymentRequests } from './components/PaymentRequests';
import { QrScannerOverlay } from './components/QrScannerOverlay';
import { ReceiptSheet } from './components/ReceiptSheet';
import { RetailerTerminal } from './components/RetailerTerminal';
import { SavedItemsModal } from './components/SavedItemsModal';
import { InstallAppModal } from './components/InstallAppModal';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ShareAppModal } from './components/ShareAppModal';
import { SideDrawer } from './components/SideDrawer';
import {
  fetchRechargeStatus,
  processMobileRecharge,
  recordTransactionInTable,
  reevaluatePendingRecharges,
  resolveTransactionTable,
  type ProcessRechargeResult,
} from './lib/transactions';
import { SimpleHistory } from './components/SimpleHistory';
import {
  NativeNotificationsCenter,
  type NativeAppNotification,
} from './components/NativeNotificationsCenter';
import { showWalletPushNotification } from './lib/pushNotifications';
import { Toast } from './components/Toast';
import {
  TransactionAuthModal,
  type TransactionAuthModalMode,
} from './components/TransactionAuthModal';
import { TravelHub } from './components/TravelHub';
import { UtilityBills, type BbpsOutcomePayload } from './components/UtilityBills';
import { WalletCard } from './components/WalletCard';
import {
  getStoredBiometricCredentialId,
  isBiometricHardwareAvailable,
  loadStoredPinRecord,
  type PinLength,
  type TransactionAuthRequest,
} from './lib/deviceAuth';
import { auth, db, handleFirestoreError, OperationType } from './lib/firebase';
import { convertFromBaseCurrency, fetchLiveExchangeRates } from './lib/fx';
import {
  detectDeviceLocationAuto,
  readStoredLocation,
} from './lib/location';
import {
  checkPayUTransactionStatus,
  claimVerifiedPayUCredit,
  INSUFFICIENT_BANK_FUNDS_MESSAGE,
  isInsufficientFundsMessage,
} from './lib/payu';
import {
  ackPromoDeduction,
  checkPromoWallet,
  grantEndUserPromo,
  notifyPromoTransactionProcessed,
  syncPromoWalletState,
} from './lib/promoJob';
import { fetchRbacProfile, recordCommission, setRbacRole, signoutRbac, updateRbacPhone } from './lib/rbac';
import type { PaymentQrStandard } from './lib/universalQrParser';
import { copyTextToClipboard, generateUserVirtualCard } from './lib/virtualCard';
import {
  formatPhoneDisplay,
  getAvatarPalette,
  normalizeHandle,
  normalizePhoneNumber,
  syncMyPhoneDirectory,
  syncMyWalletDirectory,
  toContactDocId,
} from './lib/walletQr';
import type {
  ActiveModal,
  AppTheme,
  ContactPerson,
  CurrencyCode,
  DetectedLocation,
  FeeInstitution,
  OperatorInfo,
  PaymentRequestItem,
  PromoStatus,
  ReceiptRecord,
  RechargePlan,
  ToastMessage,
  TravelOption,
  UserAccountStatus,
  UserProfile,
  UserRole,
  UtilityCategoryId,
  WalletActionType,
} from './types/wallet';
import {
  CURRENCIES,
  formatMoney,
  generateReferenceId,
  getInitials,
} from './utils/format';

const THEME_STORAGE_KEY = 'u2pay_theme_v1';

function readStoredTheme(): AppTheme {
  if (typeof window === 'undefined') return 'bright';
  const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
  return raw === 'black' || raw === 'special' ? raw : 'bright';
}

function buildHandleFromUser(user: User): string {
  const emailPrefix = (user.email || user.displayName || user.uid)
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 28);
  const base = emailPrefix.length >= 2 ? emailPrefix : `u${user.uid.slice(0, 6).toLowerCase()}`;
  return `@${base}.u2pay`;
}

function buildUserProfile(
  user: User,
  existingHandle?: string,
  role: UserRole = 'retailer',
  status: UserAccountStatus = 'active',
  businessName?: string,
  distributorId?: string,
  distributorName?: string,
  phone?: string
): UserProfile {
  const displayName = (user.displayName || user.email?.split('@')[0] || 'U2Pay User')
    .trim()
    .slice(0, 80);
  const firstName = displayName.split(/\s+/)[0] || 'User';
  const normalizedPhone = phone?.trim() || user.phoneNumber?.trim() || undefined;
  return {
    uid: user.uid,
    displayName,
    firstName,
    email: user.email || '',
    photoURL: user.photoURL || undefined,
    handle: existingHandle || buildHandleFromUser(user),
    phone: normalizedPhone,
    initials: getInitials(displayName),
    role,
    status,
    businessName,
    distributorId,
    distributorName,
  };
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [authFlowInProgress, setAuthFlowInProgress] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [activeRole, setActiveRole] = useState<UserRole>('user');
  const [authToken, setAuthToken] = useState<string>('');
  const [roleReady, setRoleReady] = useState(false);

  const [theme, setTheme] = useState<AppTheme>(readStoredTheme);
  const [balance, setBalance] = useState<number>(0);
  const [promoBalance, setPromoBalance] = useState<number>(0);
  const [promoId, setPromoId] = useState<string>('');
  const [promoStatus, setPromoStatus] = useState<PromoStatus>('none');
  const [promoExpiresAtMs, setPromoExpiresAtMs] = useState<number>(0);
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>('INR');
  const [fxRates, setFxRates] = useState<Partial<Record<CurrencyCode, number>>>({ INR: 1 });
  const [isConvertingCurrency, setIsConvertingCurrency] = useState(false);
  const [isBalanceHidden, setIsBalanceHidden] = useState<boolean>(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [billCategory, setBillCategory] = useState<UtilityCategoryId | null>(null);
  const [detectedLocation, setDetectedLocation] = useState<DetectedLocation | null>(
    readStoredLocation
  );
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [nativeNotifications, setNativeNotifications] = useState<NativeAppNotification[]>([]);
  const [nativeNotifModalOpen, setNativeNotifModalOpen] = useState(false);
  const [contacts, setContacts] = useState<ContactPerson[]>([]);
  const [requests, setRequests] = useState<PaymentRequestItem[]>([]);
  const [activeReceipt, setActiveReceipt] = useState<ReceiptRecord | null>(null);
  const [isNewConfirmation, setIsNewConfirmation] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [authModalState, setAuthModalState] = useState<{
    isOpen: boolean;
    mode: TransactionAuthModalMode;
    request: TransactionAuthRequest | null;
  }>({
    isOpen: false,
    mode: 'verify',
    request: null,
  });
  const [securitySummary, setSecuritySummary] = useState<{
    hasPin: boolean;
    pinLength?: PinLength;
    biometricEnrolled: boolean;
  }>({
    hasPin: false,
    biometricEnrolled: false,
  });

  const pendingRoleRef = useRef<UserRole | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const promoAuditLockRef = useRef<boolean>(false);
  const promoWelcomeAttemptedRef = useRef<string | null>(null);
  const authResolverRef = useRef<((ok: boolean) => void) | null>(null);
  const baseCurrency = CURRENCIES.INR;
  const currency = CURRENCIES[currencyCode];
  const activeFxRate = currencyCode === 'INR' ? 1 : fxRates[currencyCode];
  const convertedBalance = convertFromBaseCurrency(balance, currencyCode, fxRates);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Auto-detect device city/state once signed in (cached -> granted GPS -> IP fallback)
  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    setDetectingLocation(true);
    detectDeviceLocationAuto()
      .then((loc) => {
        if (active) setDetectedLocation(loc);
      })
      .catch(() => {
        // Silent fallback — user can pick manually via location sheet
      })
      .finally(() => {
        if (active) setDetectingLocation(false);
      });
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const notify = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: String(Date.now()), text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3200);
    },
    []
  );

  // Sync device security status for signed-in user
  useEffect(() => {
    if (!firebaseUser) {
      setSecuritySummary({ hasPin: false, biometricEnrolled: false });
      return;
    }
    let active = true;
    Promise.all([loadStoredPinRecord(firebaseUser.uid), isBiometricHardwareAvailable()])
      .then(([pinRec, hwAvail]) => {
        if (!active) return;
        const bioId = getStoredBiometricCredentialId(firebaseUser.uid);
        setSecuritySummary({
          hasPin: Boolean(pinRec),
          pinLength: pinRec?.pinLength,
          biometricEnrolled: Boolean(hwAvail && bioId),
        });
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const authorizeTransaction = useCallback(
    (request: TransactionAuthRequest): Promise<boolean> => {
      if (!firebaseUser) return Promise.resolve(false);
      if (authResolverRef.current) {
        authResolverRef.current(false);
        authResolverRef.current = null;
      }
      return new Promise<boolean>((resolve) => {
        authResolverRef.current = resolve;
        setAuthModalState({
          isOpen: true,
          mode: 'verify',
          request,
        });
      });
    },
    [firebaseUser]
  );

  const handleOpenSecuritySettings = useCallback(() => {
    if (!firebaseUser) return;
    if (authResolverRef.current) {
      authResolverRef.current(false);
      authResolverRef.current = null;
    }
    setAuthModalState({
      isOpen: true,
      mode: 'manage',
      request: null,
    });
  }, [firebaseUser]);

  const handleAuthModalSuccess = useCallback(() => {
    const resolve = authResolverRef.current;
    authResolverRef.current = null;
    setAuthModalState((prev) => ({ ...prev, isOpen: false, request: null }));
    resolve?.(true);
  }, []);

  const handleAuthModalCancel = useCallback(() => {
    const resolve = authResolverRef.current;
    authResolverRef.current = null;
    setAuthModalState((prev) => ({ ...prev, isOpen: false, request: null }));
    resolve?.(false);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        pendingRoleRef.current = null;
        promoWelcomeAttemptedRef.current = null;
        setUserProfile(null);
        setActiveRole('user');
        setAuthToken('');
        setRoleReady(false);
        setBalance(0);
        setPromoBalance(0);
        setPromoId('');
        setPromoStatus('none');
        setPromoExpiresAtMs(0);
        setCurrencyCode('INR');
        setFxRates({ INR: 1 });
        setIsConvertingCurrency(false);
        setReceipts([]);
        setContacts([]);
        setRequests([]);
        setActiveModal(null);
        setActiveReceipt(null);
        setIsNewConfirmation(false);
        setBillCategory(null);
        setDrawerOpen(false);
        setIsBalanceHidden(true);
        if (authResolverRef.current) {
          authResolverRef.current(false);
          authResolverRef.current = null;
        }
        setAuthModalState({ isOpen: false, mode: 'verify', request: null });
      } else {
        user.getIdToken().then(setAuthToken).catch(() => setAuthToken(''));
      }
    });
    return () => unsub();
  }, []);

  const syncBackendRole = useCallback(
    async (
      user: User,
      preferredRole?: UserRole,
      options?: { notifyOnDenied?: boolean }
    ): Promise<{ token: string; role: UserRole; phone?: string; error?: string }> => {
      const freshToken = await user.getIdToken(true);
      setAuthToken(freshToken);
      const rbac = await fetchRbacProfile(freshToken);
      let resolvedRole = rbac.profile.role;
      const backendPhone = rbac.profile.phone?.trim() || undefined;

      if (preferredRole && preferredRole !== resolvedRole) {
        try {
          const updated = await setRbacRole(freshToken, preferredRole);
          resolvedRole =
            (updated?.profile?.role as UserRole | undefined) || preferredRole;
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Could not verify requested role on server.';
          if (options?.notifyOnDenied) {
            notify(message, 'error');
          }
          return { token: freshToken, role: resolvedRole, phone: backendPhone, error: message };
        }
      }

      return { token: freshToken, role: resolvedRole, phone: backendPhone };
    },
    [notify]
  );

  // Sync user wallet document, public directory, receipts, contacts, requests
  useEffect(() => {
    if (!firebaseUser || authFlowInProgress) return;
    let active = true;
    const userRef = doc(db, 'users', firebaseUser.uid);

    const bootstrapWallet = async () => {
      setRoleReady(false);
      let attempts = 0;
      while (attempts < 3 && active) {
        try {
          const snap = await getDoc(userRef);
          if (!active) return;

          if (!snap.exists()) {
            const storedRole = (
              (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('u2pay_pending_role')) ||
              (typeof localStorage !== 'undefined' && localStorage.getItem('u2pay_pending_role'))
            ) as UserRole | null;
            const initialRole = pendingRoleRef.current || storedRole || 'user';
            const synced = await syncBackendRole(firebaseUser, initialRole, {
              notifyOnDenied: initialRole === 'admin',
            }).catch(() => ({ token: '', role: 'user' as UserRole, phone: undefined, error: undefined }));
            if (!active) return;
            const effectiveRole =
              initialRole === 'admin' && synced.role !== 'admin'
                ? synced.role
                : initialRole;

            const profile = buildUserProfile(
              firebaseUser,
              undefined,
              effectiveRole,
              'active',
              effectiveRole === 'user' ? undefined : `${firebaseUser.displayName?.split(/\s+/)[0] || 'User'}'s Store`,
              undefined,
              undefined,
              synced.phone
            );
            const payload: Record<string, unknown> = {
              uid: profile.uid,
              displayName: profile.displayName,
              email: profile.email,
              handle: profile.handle,
              currency: 'INR',
              balance: 0,
              role: effectiveRole,
              roleSelected: true,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (profile.phone) {
              payload.phone = profile.phone.slice(0, 20);
            }
            if (effectiveRole !== 'user') {
              payload.businessName = `${profile.firstName}'s Store`;
            }
            if (profile.photoURL && profile.photoURL.length <= 500) {
              payload.photoURL = profile.photoURL;
            }
            await setDoc(userRef, payload);
            setActiveRole(effectiveRole);
            setUserProfile(profile);
            setBalance(0);
            setCurrencyCode('INR');
            pendingRoleRef.current = null;
            setRoleReady(true);
            await syncMyWalletDirectory(profile);
            if (profile.phone) {
              await syncMyPhoneDirectory(profile).catch(() => {});
            }
          } else {
            const data = snap.data();
            const rawRole = data.role as UserRole | undefined;
            const validFirestoreRole: UserRole =
              rawRole === 'admin' ||
              rawRole === 'distributor' ||
              rawRole === 'retailer' ||
              rawRole === 'user'
                ? rawRole
                : 'user';
            const storedRole = (
              (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('u2pay_pending_role')) ||
              (typeof localStorage !== 'undefined' && localStorage.getItem('u2pay_pending_role'))
            ) as UserRole | null;
            const desiredRole = pendingRoleRef.current || storedRole || validFirestoreRole;
            const synced = await syncBackendRole(firebaseUser, desiredRole, {
              notifyOnDenied: desiredRole === 'admin',
            }).catch(async () => {
              const fallbackToken = await firebaseUser.getIdToken(true).catch(() => '');
              if (fallbackToken) setAuthToken(fallbackToken);
              return { token: fallbackToken, role: desiredRole, phone: undefined, error: undefined };
            });
            if (!active) return;

            const role = synced.role;
            const status = (data.status as UserAccountStatus) || 'active';
            const resolvedPhone =
              (typeof data.phone === 'string' && data.phone.trim()) ||
              synced.phone ||
              firebaseUser.phoneNumber ||
              undefined;
            setActiveRole(role);
            if (role !== validFirestoreRole || (resolvedPhone && !data.phone)) {
              await updateDoc(userRef, {
                ...(role !== validFirestoreRole ? { role } : {}),
                ...(resolvedPhone && !data.phone ? { phone: resolvedPhone.slice(0, 20) } : {}),
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
            const profile = buildUserProfile(
              firebaseUser,
              typeof data.handle === 'string' ? data.handle : undefined,
              role,
              status,
              typeof data.businessName === 'string' ? data.businessName : undefined,
              typeof data.distributorId === 'string' ? data.distributorId : undefined,
              typeof data.distributorName === 'string' ? data.distributorName : undefined,
              resolvedPhone
            );
            setUserProfile(profile);
            pendingRoleRef.current = null;
            setRoleReady(true);
            await syncMyWalletDirectory(profile);
            if (profile.phone) {
              await syncMyPhoneDirectory(profile).catch(() => {});
            }
          }
          return;
        } catch (err) {
          attempts++;
          if (attempts >= 3) {
            setRoleReady(true);
            handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
          } else {
            await new Promise((r) => setTimeout(r, 600));
          }
        }
      }
    };

    void bootstrapWallet();

    const unsubWallet = onSnapshot(
      userRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const nextBalance = Number(data.balance);
        setBalance(Number.isFinite(nextBalance) ? nextBalance : 0);

        const nextPromoBal = Number(data.promoBalance);
        setPromoBalance(Number.isFinite(nextPromoBal) && nextPromoBal > 0 ? nextPromoBal : 0);
        setPromoId(typeof data.promoId === 'string' ? data.promoId : '');
        setPromoStatus(
          data.promoStatus === 'active' || data.promoStatus === 'deducted'
            ? data.promoStatus
            : 'none'
        );
        const nextExpiresAt = Number(data.promoExpiresAtMs);
        setPromoExpiresAtMs(Number.isFinite(nextExpiresAt) && nextExpiresAt > 0 ? nextExpiresAt : 0);

        if (data.currency === 'INR' || data.currency === 'USD' || data.currency === 'EUR') {
          setCurrencyCode(data.currency);
        }
        const rawRole = data.role as UserRole | undefined;
        const role: UserRole =
          rawRole === 'admin' ||
          rawRole === 'distributor' ||
          rawRole === 'retailer' ||
          rawRole === 'user'
            ? rawRole
            : 'user';
        const status = (data.status as UserAccountStatus) || 'active';
        setActiveRole(role);
        setUserProfile((prev) => ({
          ...buildUserProfile(
            firebaseUser,
            typeof data.handle === 'string' ? data.handle : undefined,
            role,
            status,
            typeof data.businessName === 'string' ? data.businessName : undefined,
            typeof data.distributorId === 'string' ? data.distributorId : undefined,
            typeof data.distributorName === 'string' ? data.distributorName : undefined,
            typeof data.phone === 'string' && data.phone.trim() ? data.phone.trim() : prev?.phone
          ),
          promoBalance: Number.isFinite(nextPromoBal) && nextPromoBal > 0 ? nextPromoBal : 0,
          promoId: typeof data.promoId === 'string' ? data.promoId : undefined,
          promoStatus:
            data.promoStatus === 'active' || data.promoStatus === 'deducted'
              ? data.promoStatus
              : 'none',
          promoExpiresAtMs:
            Number.isFinite(nextExpiresAt) && nextExpiresAt > 0 ? nextExpiresAt : undefined,
        }));
      },
      (err) => {
        console.error('Wallet listener error:', err);
      }
    );

    const receiptsQuery = query(
      collection(db, 'users', firebaseUser.uid, 'receipts'),
      where('ownerId', '==', firebaseUser.uid),
      limit(50)
    );
    const unsubReceipts = onSnapshot(
      receiptsQuery,
      (snap) => {
        const list: ReceiptRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              referenceId: String(data.referenceId || d.id),
              type: (data.type as WalletActionType) || 'bill',
              title: String(data.title || 'Wallet Action'),
              counterparty: String(data.counterparty || 'U2Pay Wallet'),
              subtitle: String(data.subtitle || ''),
              amount: Number(data.amount) || 0,
              direction: (data.direction as ReceiptRecord['direction']) || 'debit',
              timestamp: timestampToIso(data.createdAt),
              status: (data.status as ReceiptRecord['status']) || 'Completed',
              paymentMethod:
                typeof data.paymentMethod === 'string' ? data.paymentMethod : undefined,
              gatewayOrderId:
                typeof data.gatewayOrderId === 'string' ? data.gatewayOrderId : undefined,
              gatewayPaymentId:
                typeof data.gatewayPaymentId === 'string' ? data.gatewayPaymentId : undefined,
              reevaluateAtMs:
                typeof data.reevaluateAtMs === 'number' ? data.reevaluateAtMs : undefined,
              reevaluatedAtMs:
                typeof data.reevaluatedAtMs === 'number' ? data.reevaluatedAtMs : undefined,
              technicalErrorCode:
                typeof data.technicalErrorCode === 'string' ? data.technicalErrorCode : undefined,
              refunded:
                typeof data.refunded === 'boolean' ? data.refunded : undefined,
            };
          })
          .filter(
            (item) => item.type !== 'promo_credit' && item.type !== 'promo_deduction'
          )
          .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
        setReceipts(list);
        const alerts: NativeAppNotification[] = list.map((r) => ({
          id: r.referenceId,
          title: r.direction === 'credit' ? 'Funds Credited · U2Pay' : 'Funds Debited · U2Pay',
          body: `${r.title} · ${r.subtitle || r.counterparty}`,
          amount: r.amount,
          direction: r.direction === 'credit' ? 'credit' : 'debit',
          timestamp: r.timestamp,
          read: true,
          referenceId: r.referenceId,
        }));
        setNativeNotifications(alerts);
      },
      (err) => {
        console.error('Receipts listener error:', err);
      }
    );

    const contactsQuery = query(
      collection(db, 'users', firebaseUser.uid, 'contacts'),
      where('ownerId', '==', firebaseUser.uid),
      limit(40)
    );
    const unsubContacts = onSnapshot(
      contactsQuery,
      (snap) => {
        const list: ContactPerson[] = snap.docs
          .map((d): ContactPerson => {
            const data = d.data();
            const handle = String(data.handle || '');
            const palette = getAvatarPalette(handle || d.id);
            return {
              id: d.id,
              name: String(data.name || handle),
              initials: String(data.initials || getInitials(String(data.name || 'U'))),
              handle,
              phone: typeof data.phone === 'string' ? data.phone : '',
              recipientUid:
                typeof data.recipientUid === 'string' ? data.recipientUid : undefined,
              source: data.source === 'synced' ? 'synced' : 'recent',
              updatedAt: timestampToIso(data.updatedAt),
              avatarBg: palette.avatarBg,
              avatarText: palette.avatarText,
            };
          })
          .sort(
            (a, b) =>
              Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0')
          );
        setContacts(list);
      },
      (err) => {
        console.error('Contacts listener error:', err);
      }
    );

    const requestsQuery = query(
      collection(db, 'users', firebaseUser.uid, 'requests'),
      where('ownerId', '==', firebaseUser.uid),
      limit(40)
    );
    const unsubRequests = onSnapshot(
      requestsQuery,
      (snap) => {
        const list: PaymentRequestItem[] = snap.docs
          .map((d) => {
            const data = d.data();
            const iso = timestampToIso(data.createdAt);
            return {
              _sortMs: Date.parse(iso) || 0,
              item: {
                id: d.id,
                direction: data.direction === 'incoming' ? 'incoming' : 'outgoing',
                name: String(data.name || 'Contact'),
                initials: String(data.initials || 'U'),
                handle: String(data.handle || ''),
                amount: Number(data.amount) || 0,
                reason: String(data.reason || 'Payment request'),
                date: new Date(iso).toLocaleDateString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                }),
                status:
                  data.status === 'paid' || data.status === 'declined'
                    ? data.status
                    : 'pending',
                reminded: Boolean(data.reminded),
              } as PaymentRequestItem,
            };
          })
          .sort((a, b) => b._sortMs - a._sortMs)
          .map((entry) => entry.item);
        setRequests(list);
      },
      (err) => {
        console.error('Requests listener error:', err);
      }
    );

    return () => {
      active = false;
      unsubWallet();
      unsubReceipts();
      unsubContacts();
      unsubRequests();
    };
  }, [firebaseUser, authFlowInProgress]);

  const showReceipt = useCallback((record: ReceiptRecord, isNew = true) => {
    setIsNewConfirmation(isNew);
    setActiveReceipt(record);
  }, []);

  const userVirtualCard = useMemo(() => {
    if (!userProfile) return null;
    return generateUserVirtualCard({
      uid: userProfile.uid,
      email: userProfile.email,
      handle: userProfile.handle,
      displayName: userProfile.displayName,
    });
  }, [userProfile]);

  const handleCopy = useCallback(
    async (value: string, label: string, preCopied?: boolean) => {
      const copied = typeof preCopied === 'boolean' ? preCopied : await copyTextToClipboard(value);
      if (copied) {
        notify(`${label} copied`, 'success');
      } else {
        notify(`Could not access clipboard for ${label}`, 'error');
      }
    },
    [notify]
  );

  const persistOwnerReceipt = useCallback(
    async (params: {
      referenceId: string;
      type: WalletActionType;
      title: string;
      counterparty: string;
      subtitle: string;
      amount: number;
      direction: 'credit' | 'debit' | 'info';
      status: ReceiptRecord['status'];
      paymentMethod?: string;
      gatewayOrderId?: string;
      gatewayPaymentId?: string;
      reevaluateAtMs?: number;
      reevaluatedAtMs?: number;
      technicalErrorCode?: string;
      refunded?: boolean;
    }): Promise<ReceiptRecord> => {
      if (!firebaseUser) {
        throw new Error('Not signed in.');
      }
      const receiptId = params.referenceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      const docData: Record<string, unknown> = {
        ownerId: firebaseUser.uid,
        referenceId: receiptId,
        type: params.type,
        title: params.title.slice(0, 100),
        counterparty: params.counterparty.slice(0, 120),
        subtitle: params.subtitle.slice(0, 140),
        amount: Math.round(params.amount * 100) / 100,
        direction: params.direction,
        status: params.status,
        createdAt: serverTimestamp(),
      };
      if (params.paymentMethod) {
        docData.paymentMethod = params.paymentMethod.slice(0, 60);
      }
      if (params.gatewayOrderId) {
        docData.gatewayOrderId = params.gatewayOrderId.slice(0, 100);
      }
      if (params.gatewayPaymentId) {
        docData.gatewayPaymentId = params.gatewayPaymentId.slice(0, 100);
      }

      await setDoc(doc(db, 'users', firebaseUser.uid, 'receipts', receiptId), docData);

      // Persist into distinct top-level transaction table (wallet_transactions, mobile_recharges, or bill_payments)
      const targetTable = resolveTransactionTable(params.type);
      const tableDocData: Record<string, unknown> = {
        ...docData,
        transactionId: receiptId,
      };
      if (targetTable === 'mobile_recharges') {
        tableDocData.mobileNumber = params.counterparty.slice(0, 24);
        tableDocData.planLabel = params.subtitle.slice(0, 100);
        if (params.reevaluateAtMs) tableDocData.reevaluateAtMs = params.reevaluateAtMs;
        if (params.reevaluatedAtMs) tableDocData.reevaluatedAtMs = params.reevaluatedAtMs;
        if (params.technicalErrorCode) tableDocData.technicalErrorCode = params.technicalErrorCode.slice(0, 64);
        if (typeof params.refunded === 'boolean') tableDocData.refunded = params.refunded;
      } else if (targetTable === 'bill_payments') {
        tableDocData.billerName = params.title.slice(0, 100);
      }
      void setDoc(doc(db, targetTable, receiptId), tableDocData).catch(() => {
        // Non-blocking fallback if rules have not yet propagated
      });
      if (authToken) {
        void recordTransactionInTable(authToken, targetTable, {
          referenceId: receiptId,
          type: params.type,
          title: params.title,
          counterparty: params.counterparty,
          subtitle: params.subtitle,
          amount: Math.round(params.amount * 100) / 100,
          direction: params.direction,
          status: params.status,
          paymentMethod: params.paymentMethod,
          gatewayOrderId: params.gatewayOrderId,
          gatewayPaymentId: params.gatewayPaymentId,
          ...(targetTable === 'mobile_recharges'
            ? {
                mobileNumber: params.counterparty,
                planLabel: params.subtitle,
                reevaluateAtMs: params.reevaluateAtMs,
                reevaluatedAtMs: params.reevaluatedAtMs,
                technicalErrorCode: params.technicalErrorCode,
                refunded: params.refunded,
              }
            : {}),
          ...(targetTable === 'bill_payments' ? { billerName: params.title } : {}),
        }).catch(() => {});
      }

      return {
        id: receiptId,
        referenceId: receiptId,
        type: params.type,
        title: params.title,
        counterparty: params.counterparty,
        subtitle: params.subtitle,
        amount: Math.round(params.amount * 100) / 100,
        direction: params.direction,
        timestamp: new Date().toISOString(),
        status: params.status,
        paymentMethod: params.paymentMethod,
        gatewayOrderId: params.gatewayOrderId,
        gatewayPaymentId: params.gatewayPaymentId,
        tableName: targetTable,
        reevaluateAtMs: params.reevaluateAtMs,
        reevaluatedAtMs: params.reevaluatedAtMs,
        technicalErrorCode: params.technicalErrorCode,
        refunded: params.refunded,
      };
    },
    [authToken, firebaseUser]
  );

  const applyEndUserPromoDeduction = useCallback(
    async (params: {
      reason: 'expired' | 'transaction_processed';
      expectedPromoId?: string;
    }): Promise<void> => {
      if (!firebaseUser || promoAuditLockRef.current) return;
      promoAuditLockRef.current = true;
      try {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const result = await runTransaction(db, async (tx) => {
          const snap = await tx.get(userRef);
          if (!snap.exists()) return null;
          const data = snap.data();
          if (data.role !== 'user' || data.promoStatus !== 'active') return null;

          const currentPromo = Number(data.promoBalance) || 0;
          if (currentPromo <= 0) {
            tx.update(userRef, {
              promoBalance: 0,
              promoStatus: 'deducted',
              promoLastCheckedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return null;
          }

          const currentBal = Number(data.balance) || 0;
          const deductAmount = Math.round(Math.min(currentBal, currentPromo) * 100) / 100;
          const nextNetBal = Math.max(0, Math.round((currentBal - deductAmount) * 100) / 100);
          const resolvedPromoId =
            typeof data.promoId === 'string' && data.promoId
              ? data.promoId
              : params.expectedPromoId || 'PRM_RECONCILED';

          tx.update(userRef, {
            balance: nextNetBal,
            promoBalance: 0,
            promoStatus: 'deducted',
            promoLastCheckedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          return {
            deductAmount,
            nextNetBal,
            resolvedPromoId,
          };
        });

        if (!result) return;

        const token =
          authToken || (await firebaseUser.getIdToken().catch(() => ''));
        if (token) {
          await ackPromoDeduction(token, {
            promoId: result.resolvedPromoId,
            deductedAmount: result.deductAmount,
            newNetBalance: result.nextNetBal,
            reason: params.reason,
          }).catch(() => null);
        }
      } catch (err) {
        console.warn('Promo deduction reconciliation skipped:', err);
      } finally {
        promoAuditLockRef.current = false;
      }
    },
    [authToken, firebaseUser]
  );

  const grantEndUserPromoCredit = useCallback(
    async (source: 'welcome' | 'topup') => {
      if (!firebaseUser || activeRole !== 'user') return;
      const token =
        authToken || (await firebaseUser.getIdToken().catch(() => ''));
      if (!token) return;

      try {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) return;
        const data = snap.data();
        if (data.role !== 'user') return;
        const currentPromo = Number(data.promoBalance) || 0;
        const currentStatus =
          data.promoStatus === 'active' || data.promoStatus === 'deducted'
            ? (data.promoStatus as PromoStatus)
            : 'none';
        if (source === 'welcome' && 'promoStatus' in data) return;
        if (currentPromo > 0 || currentStatus === 'active') return;

        const grant = await grantEndUserPromo(token, {
          source,
          balance: Number(data.balance) || 0,
          currentPromoBalance: currentPromo,
          currentPromoStatus: currentStatus,
        });

        await runTransaction(db, async (tx) => {
          const fresh = await tx.get(userRef);
          if (!fresh.exists()) return;
          const freshData = fresh.data();
          const freshBal = Number(freshData.balance) || 0;
          const freshPromo = Number(freshData.promoBalance) || 0;
          if (freshPromo > 0 || freshData.promoStatus === 'active') return;

          tx.update(userRef, {
            balance: Math.round((freshBal + grant.bonusAmount) * 100) / 100,
            promoBalance: grant.bonusAmount,
            promoId: grant.promoId,
            promoStatus: 'active',
            promoExpiresAtMs: grant.expiresAtMs,
            promoLastCheckedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
      } catch {
        // Silent if promo already claimed or not eligible
      }
    },
    [activeRole, authToken, firebaseUser]
  );

  // One-time welcome promotional credit + periodic background wallet check for End Users
  useEffect(() => {
    if (!firebaseUser || !authToken || authFlowInProgress || activeRole !== 'user') {
      return;
    }

    if (promoWelcomeAttemptedRef.current !== firebaseUser.uid) {
      promoWelcomeAttemptedRef.current = firebaseUser.uid;
      void grantEndUserPromoCredit('welcome');
    }
  }, [activeRole, authFlowInProgress, authToken, firebaseUser, grantEndUserPromoCredit]);

  useEffect(() => {
    if (!firebaseUser || !authToken || authFlowInProgress || activeRole !== 'user') {
      return;
    }

    let cancelled = false;

    const runBackgroundCheck = async () => {
      if (cancelled) return;
      try {
        const res = await checkPromoWallet(authToken, {
          role: 'user',
          balance,
          promoBalance,
          promoId: promoId || undefined,
          promoStatus,
          promoExpiresAtMs: promoExpiresAtMs || undefined,
        });
        if (cancelled) return;

        const isLocallyExpired =
          promoStatus === 'active' &&
          promoBalance > 0 &&
          promoExpiresAtMs > 0 &&
          Date.now() >= promoExpiresAtMs;

        if (res.pendingDeduction || isLocallyExpired) {
          await applyEndUserPromoDeduction({
            reason: res.pendingDeduction?.reason || 'expired',
            expectedPromoId: res.pendingDeduction?.promoId || promoId,
          });
        }
      } catch {
        // Periodic check will retry on next tick
      }
    };

    void syncPromoWalletState(authToken, {
      role: 'user',
      balance,
      promoBalance,
      promoId: promoId || undefined,
      promoStatus,
      promoExpiresAtMs: promoExpiresAtMs || undefined,
    })
      .then((res) => {
        if (!cancelled && res.pendingDeduction) {
          void applyEndUserPromoDeduction({
            reason: res.pendingDeduction.reason,
            expectedPromoId: res.pendingDeduction.promoId,
          });
        }
      })
      .catch(() => null);

    void runBackgroundCheck();

    const intervalId = window.setInterval(() => {
      void runBackgroundCheck();
    }, 60000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    activeRole,
    applyEndUserPromoDeduction,
    authFlowInProgress,
    authToken,
    balance,
    firebaseUser,
    promoBalance,
    promoExpiresAtMs,
    promoId,
    promoStatus,
  ]);

  const debitWalletBalance = useCallback(
    async (amount: number): Promise<boolean> => {
      if (!firebaseUser) return false;
      const userRef = doc(db, 'users', firebaseUser.uid);
      try {
        const outcome = await runTransaction(db, async (tx) => {
          const snap = await tx.get(userRef);
          if (!snap.exists()) throw new Error('Wallet account not found.');
          const data = snap.data();
          const current = Number(data.balance) || 0;
          if (current < amount) {
            throw new Error(
              `Insufficient wallet balance. Available: ${formatMoney(current, baseCurrency)}.`
            );
          }

          const afterTx = Math.round((current - amount) * 100) / 100;
          const currentPromo = Number(data.promoBalance) || 0;
          const hasActivePromo =
            data.role === 'user' && data.promoStatus === 'active' && currentPromo > 0;

          if (hasActivePromo) {
            const bonusDeduction = Math.round(Math.min(afterTx, currentPromo) * 100) / 100;
            const finalBalance = Math.max(0, Math.round((afterTx - bonusDeduction) * 100) / 100);
            tx.update(userRef, {
              balance: finalBalance,
              promoBalance: 0,
              promoStatus: 'deducted',
              promoLastCheckedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return {
              bonusDeduction,
              finalBalance,
              promoId: typeof data.promoId === 'string' && data.promoId ? data.promoId : 'PRM',
            };
          }

          tx.update(userRef, {
            balance: afterTx,
            updatedAt: serverTimestamp(),
          });
          return {
            bonusDeduction: 0,
            finalBalance: afterTx,
            promoId: '',
          };
        });

        if (outcome.bonusDeduction > 0) {
          const token =
            authToken || (await firebaseUser.getIdToken().catch(() => ''));
          if (token) {
            await ackPromoDeduction(token, {
              promoId: outcome.promoId,
              deductedAmount: outcome.bonusDeduction,
              newNetBalance: outcome.finalBalance,
              reason: 'transaction_processed',
            }).catch(() => null);
          }
        }

        return true;
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Could not update wallet balance.',
          'error'
        );
        return false;
      }
    },
    [authToken, baseCurrency, firebaseUser, notify]
  );

  const handleSaveContact = useCallback(
    async (entry: {
      name: string;
      handle: string;
      phone?: string;
      recipientUid?: string;
      source: 'synced' | 'recent';
    }) => {
      if (!firebaseUser) return;
      const normalized = normalizeHandle(entry.handle);
      if (!normalized) return;
      const docId = toContactDocId(entry.recipientUid || normalized);
      const payload: Record<string, unknown> = {
        ownerId: firebaseUser.uid,
        name: entry.name.trim().slice(0, 80) || normalized,
        initials: getInitials(entry.name.trim() || normalized),
        handle: normalized.slice(0, 64),
        source: entry.source,
        updatedAt: serverTimestamp(),
      };
      if (entry.phone) payload.phone = entry.phone.slice(0, 20);
      if (entry.recipientUid) payload.recipientUid = entry.recipientUid.slice(0, 128);

      await setDoc(doc(db, 'users', firebaseUser.uid, 'contacts', docId), payload, {
        merge: true,
      });
    },
    [firebaseUser]
  );

  const handleUpdateMyPhone = useCallback(
    async (rawPhone: string): Promise<boolean> => {
      if (!firebaseUser || !userProfile) return false;
      const parsed = normalizePhoneNumber(rawPhone);
      if (!parsed.valid) {
        notify(parsed.error || 'Enter a valid phone number.', 'error');
        return false;
      }

      const previousPhone = userProfile.phone;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          phone: parsed.e164.slice(0, 20),
          updatedAt: serverTimestamp(),
        });

        const updatedProfile: UserProfile = {
          ...userProfile,
          phone: parsed.e164,
        };
        await syncMyPhoneDirectory(updatedProfile, parsed.e164, previousPhone);
        setUserProfile(updatedProfile);

        const token = authToken || (await firebaseUser.getIdToken().catch(() => ''));
        if (token) {
          await updateRbacPhone(token, parsed.e164).catch(() => null);
        }

        notify('Phone number linked for P2P transfers', 'success');
        return true;
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Could not save phone number.',
          'error'
        );
        return false;
      }
    },
    [authToken, firebaseUser, notify, userProfile]
  );

  const handleAtomicTransfer = useCallback(
    async (
      payload: {
        recipientUid: string;
        recipientName: string;
        recipientHandle: string;
        recipientPhone?: string;
        amount: number;
        note: string;
      },
      transferType: 'p2p' | 'qr'
    ): Promise<boolean> => {
      if (!firebaseUser || !userProfile) return false;
      if (payload.recipientUid === firebaseUser.uid) {
        notify('You cannot send money to your own wallet.', 'error');
        return false;
      }

      const amount = Math.round(payload.amount * 100) / 100;
      if (balance < amount) {
        notify(
          `Insufficient wallet balance. Available: ${formatMoney(balance, baseCurrency)}.`,
          'error'
        );
        return false;
      }

      const authorized = await authorizeTransaction({
        title:
          transferType === 'qr'
            ? `Pay QR · ${payload.recipientName}`
            : `Send to ${payload.recipientName}`,
        subtitle: normalizeHandle(payload.recipientHandle),
        amount,
        currency: baseCurrency,
        category: 'transfer',
      });
      if (!authorized) {
        notify('Transaction authentication cancelled.', 'info');
        return false;
      }

      const referenceId = generateReferenceId(transferType === 'qr' ? 'QRP' : 'P2P');
      const transferId = `tx_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;

      const senderRef = doc(db, 'users', firebaseUser.uid);
      const recipientRef = doc(db, 'users', payload.recipientUid);
      const transferRef = doc(db, 'walletTransfers', transferId);
      const senderReceiptRef = doc(
        db,
        'users',
        firebaseUser.uid,
        'receipts',
        referenceId
      );
      const recipientReceiptRef = doc(
        db,
        'users',
        payload.recipientUid,
        'receipts',
        referenceId
      );

      await runTransaction(db, async (tx) => {
        const senderSnap = await tx.get(senderRef);
        const recipientSnap = await tx.get(recipientRef);

        if (!senderSnap.exists()) {
          throw new Error('Your wallet account could not be loaded.');
        }
        if (!recipientSnap.exists()) {
          throw new Error('Recipient wallet does not exist.');
        }

        const senderBal = Number(senderSnap.data().balance) || 0;
        const recipientBal = Number(recipientSnap.data().balance) || 0;

        if (senderBal < amount) {
          throw new Error(
            `Insufficient wallet balance. Available: ${formatMoney(senderBal, baseCurrency)}.`
          );
        }

        const nextSenderBal = Math.round((senderBal - amount) * 100) / 100;
        const nextRecipientBal = Math.round((recipientBal + amount) * 100) / 100;

        const transferDoc: Record<string, unknown> = {
          transferId,
          referenceId,
          senderUid: firebaseUser.uid,
          senderName: userProfile.displayName.slice(0, 80),
          senderHandle: userProfile.handle.slice(0, 64),
          recipientUid: payload.recipientUid,
          recipientName: payload.recipientName.slice(0, 80),
          recipientHandle: normalizeHandle(payload.recipientHandle).slice(0, 64),
          amount,
          type: transferType,
          createdAt: serverTimestamp(),
        };
        if (payload.note.trim()) {
          transferDoc.note = payload.note.trim().slice(0, 80);
        }

        tx.set(transferRef, transferDoc);
        tx.update(senderRef, {
          balance: nextSenderBal,
          lastTransferId: transferId,
          updatedAt: serverTimestamp(),
        });
        tx.update(recipientRef, {
          balance: nextRecipientBal,
          lastTransferId: transferId,
          updatedAt: serverTimestamp(),
        });
        tx.set(senderReceiptRef, {
          ownerId: firebaseUser.uid,
          referenceId,
          type: transferType === 'qr' ? 'qr' : 'transfer_out',
          title:
            transferType === 'qr'
              ? `Paid QR · ${payload.recipientName}`
              : `Sent to ${payload.recipientName}`,
          counterparty: normalizeHandle(payload.recipientHandle),
          subtitle: payload.note.trim() || (transferType === 'qr' ? 'Personal QR Pay' : 'Wallet Transfer'),
          amount,
          direction: 'debit',
          status: 'Completed',
          paymentMethod: 'U2Pay Wallet',
          gatewayOrderId: transferId,
          createdAt: serverTimestamp(),
        });
        tx.set(recipientReceiptRef, {
          ownerId: payload.recipientUid,
          referenceId,
          type: 'transfer_in',
          title: `Received from ${userProfile.displayName}`,
          counterparty: userProfile.handle,
          subtitle:
            payload.note.trim() ||
            (transferType === 'qr' ? 'Personal QR Received' : 'Wallet Transfer'),
          amount,
          direction: 'credit',
          status: 'Completed',
          paymentMethod: 'U2Pay Wallet',
          gatewayOrderId: transferId,
          createdAt: serverTimestamp(),
        });
      });

      await handleSaveContact({
        name: payload.recipientName,
        handle: payload.recipientHandle,
        phone: payload.recipientPhone,
        recipientUid: payload.recipientUid,
        source: 'recent',
      });

      const token =
        authToken || (await firebaseUser.getIdToken().catch(() => ''));

      if (token) {
        void recordTransactionInTable(token, 'wallet_transactions', {
          referenceId,
          type: transferType === 'qr' ? 'qr' : 'transfer_out',
          title:
            transferType === 'qr'
              ? `Paid QR · ${payload.recipientName}`
              : `Sent to ${payload.recipientName}`,
          counterparty: normalizeHandle(payload.recipientHandle),
          subtitle:
            payload.note.trim() ||
            (transferType === 'qr' ? 'Personal QR Pay' : 'Wallet Transfer'),
          amount,
          direction: 'debit',
          status: 'Completed',
          paymentMethod: 'U2Pay Wallet',
          gatewayOrderId: transferId,
        }).catch(() => null);
      }

      if (activeRole === 'user' && promoStatus === 'active' && promoBalance > 0) {
        if (token) {
          await notifyPromoTransactionProcessed(token, {
            referenceId,
            promoBalance,
            promoId: promoId || undefined,
            balanceAfterTx: Math.max(0, Math.round((balance - amount) * 100) / 100),
          }).catch(() => null);
        }
        await applyEndUserPromoDeduction({
          reason: 'transaction_processed',
          expectedPromoId: promoId || undefined,
        });
      }

      showWalletPushNotification('Funds Debited · U2Pay Wallet', {
        body: `Successfully sent ${formatMoney(amount, baseCurrency)} to ${payload.recipientName}.`,
      });

      showReceipt({
        id: referenceId,
        referenceId,
        type: transferType === 'qr' ? 'qr' : 'transfer_out',
        title:
          transferType === 'qr'
            ? `Paid QR · ${payload.recipientName}`
            : `Sent to ${payload.recipientName}`,
        counterparty: normalizeHandle(payload.recipientHandle),
        subtitle:
          payload.note.trim() ||
          (transferType === 'qr' ? 'Personal QR Pay' : 'Wallet Transfer'),
        amount,
        direction: 'debit',
        timestamp: new Date().toISOString(),
        status: 'Completed',
        paymentMethod: 'U2Pay Wallet',
        gatewayOrderId: transferId,
      });

      return true;
    },
    [
      activeRole,
      applyEndUserPromoDeduction,
      authToken,
      authorizeTransaction,
      balance,
      baseCurrency,
      firebaseUser,
      handleSaveContact,
      notify,
      promoBalance,
      promoId,
      promoStatus,
      showReceipt,
      userProfile,
    ]
  );

  const handleWalletUpiPhoneTransfer = useCallback(
    async (payload: {
      recipientName: string;
      recipientVpa: string;
      recipientPhone: string;
      amount: number;
      note: string;
    }): Promise<boolean> => {
      if (!firebaseUser || !userProfile) return false;
      const amount = Math.round(payload.amount * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return false;
      if (balance < amount) {
        notify(
          `Insufficient wallet balance. Available: ${formatMoney(balance, baseCurrency)}.`,
          'error'
        );
        return false;
      }

      const authorized = await authorizeTransaction({
        title: `Pay ${payload.recipientName}`,
        subtitle: payload.recipientVpa,
        amount,
        currency: baseCurrency,
        category: 'transfer',
      });
      if (!authorized) {
        notify('Transaction authentication cancelled.', 'info');
        return false;
      }

      const ok = await debitWalletBalance(amount);
      if (!ok) return false;

      const referenceId = generateReferenceId('UPI');
      const rec = await persistOwnerReceipt({
        referenceId,
        type: 'transfer_out',
        title: `Paid ${payload.recipientName}`,
        counterparty: payload.recipientVpa,
        subtitle:
          payload.note.trim() ||
          `UPI · ${formatPhoneDisplay(payload.recipientPhone)}`,
        amount,
        direction: 'debit',
        status: 'Completed',
        paymentMethod: 'U2Pay Wallet · UPI',
      });

      await handleSaveContact({
        name: payload.recipientName,
        handle: payload.recipientVpa,
        phone: payload.recipientPhone,
        source: 'recent',
      }).catch(() => {});

      showReceipt(rec);
      return true;
    },
    [
      authorizeTransaction,
      balance,
      baseCurrency,
      debitWalletBalance,
      firebaseUser,
      handleSaveContact,
      notify,
      persistOwnerReceipt,
      showReceipt,
      userProfile,
    ]
  );

  const handleUniversalQrWalletPay = useCallback(
    async (payload: {
      standard: PaymentQrStandard;
      payeeName: string;
      payeeVpa?: string;
      merchantId?: string;
      transactionRef?: string;
      amount: number;
      note: string;
    }): Promise<boolean> => {
      if (!firebaseUser || !userProfile) return false;
      const amount = Math.round(payload.amount * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return false;
      if (amount > 100000) {
        notify(`Maximum single QR payment is ${formatMoney(100000, baseCurrency)}.`, 'error');
        return false;
      }
      if (balance < amount) {
        notify(
          `Insufficient wallet balance. Available: ${formatMoney(balance, baseCurrency)}.`,
          'error'
        );
        return false;
      }

      const counterparty =
        payload.payeeVpa || payload.merchantId || `${payload.standard} Merchant`;

      const authorized = await authorizeTransaction({
        title: `Pay QR · ${payload.payeeName}`,
        subtitle: counterparty,
        amount,
        currency: baseCurrency,
        category: 'transfer',
      });
      if (!authorized) {
        notify('Transaction authentication cancelled.', 'info');
        return false;
      }

      const ok = await debitWalletBalance(amount);
      if (!ok) return false;

      const referenceId = generateReferenceId('QRW');
      const rec = await persistOwnerReceipt({
        referenceId,
        type: 'qr',
        title: `Paid QR · ${payload.payeeName}`,
        counterparty,
        subtitle: payload.note.trim() || `${payload.standard} · Internal Wallet Pay`,
        amount,
        direction: 'debit',
        status: 'Completed',
        paymentMethod: 'U2Pay Wallet',
        gatewayOrderId: payload.transactionRef,
      });

      if (payload.payeeVpa || payload.merchantId) {
        await handleSaveContact({
          name: payload.payeeName,
          handle: payload.payeeVpa || payload.merchantId || payload.payeeName,
          source: 'recent',
        }).catch(() => {});
      }

      showReceipt(rec);
      return true;
    },
    [
      authorizeTransaction,
      balance,
      baseCurrency,
      debitWalletBalance,
      firebaseUser,
      handleSaveContact,
      notify,
      persistOwnerReceipt,
      showReceipt,
      userProfile,
    ]
  );

  const handlePaymentOutcome = useCallback(
    async (payload: TopUpOutcomePayload): Promise<boolean> => {
      if (!firebaseUser) return false;

      if (payload.status === 'Completed') {
        if (!payload.gatewayOrderId) {
          notify(
            'Missing PayU transaction ID. Your wallet balance was not updated.',
            'error'
          );
          return false;
        }

        let exactVerifiedAmount = 0;
        let verifiedReferenceId = payload.referenceId;
        let verifiedMihpayid = payload.gatewayPaymentId;
        try {
          const claim = await claimVerifiedPayUCredit(payload.gatewayOrderId);
          exactVerifiedAmount = Math.round(claim.amount * 100) / 100;
          verifiedReferenceId = claim.referenceId || payload.referenceId;
          verifiedMihpayid = claim.mihpayid || payload.gatewayPaymentId;
        } catch (err) {
          notify(
            err instanceof Error
              ? err.message
              : 'Payment verification failed on server. Your wallet was not credited.',
            'error'
          );
          return false;
        }

        if (!Number.isFinite(exactVerifiedAmount) || exactVerifiedAmount <= 0) {
          notify('Invalid verified deposit amount.', 'error');
          return false;
        }

        const userRef = doc(db, 'users', firebaseUser.uid);
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(userRef);
          const current = snap.exists() ? Number(snap.data().balance) || 0 : 0;
          const next = Math.round((current + exactVerifiedAmount) * 100) / 100;
          tx.update(userRef, {
            balance: next,
            updatedAt: serverTimestamp(),
          });
        });

        const record = await persistOwnerReceipt({
          referenceId: verifiedReferenceId,
          type: 'topup',
          title: 'Wallet Top-Up',
          counterparty: payload.paymentMethod,
          subtitle: payload.reason || 'Verified PayU UPI Deposit',
          amount: exactVerifiedAmount,
          direction: 'credit',
          status: 'Completed',
          paymentMethod: payload.paymentMethod,
          gatewayOrderId: payload.gatewayOrderId,
          gatewayPaymentId: verifiedMihpayid,
        });

        showReceipt(record);
        notify(`Added ${formatMoney(exactVerifiedAmount, baseCurrency)} to wallet`, 'success');
        if (activeRole === 'user' && promoBalance <= 0) {
          void grantEndUserPromoCredit('topup');
        }
        return true;
      }

      // Non-completed outcomes NEVER update wallet balance
      const isInsufficient =
        payload.failureCode === 'INSUFFICIENT_FUNDS' ||
        isInsufficientFundsMessage(payload.reason);
      const safeReason = isInsufficient
        ? INSUFFICIENT_BANK_FUNDS_MESSAGE
        : payload.reason ||
          (payload.cancelled
            ? 'Payment cancelled before bank confirmation.'
            : 'PayU UPI deposit did not complete.');

      if (payload.amount > 0) {
        await persistOwnerReceipt({
          referenceId: payload.referenceId,
          type: 'topup',
          title:
            payload.status === 'Pending'
              ? 'Top-Up Pending'
              : payload.cancelled
                ? 'Top-Up Cancelled'
                : isInsufficient
                  ? 'Top-Up Failed (Insufficient Funds)'
                  : 'Top-Up Failed',
          counterparty: payload.paymentMethod,
          subtitle: safeReason,
          amount: payload.amount,
          direction: 'info',
          status: payload.status === 'Pending' ? 'Pending' : 'Failed',
          paymentMethod: payload.paymentMethod,
          gatewayOrderId: payload.gatewayOrderId,
          gatewayPaymentId: payload.gatewayPaymentId,
        }).catch(() => {});
      }

      if (payload.status === 'Failed') {
        notify(safeReason, 'error');
      } else {
        notify(safeReason, 'info');
      }
      return false;
    },
    [
      activeRole,
      baseCurrency,
      firebaseUser,
      grantEndUserPromoCredit,
      notify,
      persistOwnerReceipt,
      promoBalance,
      showReceipt,
    ]
  );

  // Handle browser redirect returns from PayU callback (/api/payments/payu/callback)
  const handledRedirectTxnRef = useRef<string | null>(null);
  useEffect(() => {
    if (!firebaseUser || !userProfile) return;
    const params = new URLSearchParams(window.location.search);
    const payuStatus = params.get('payu_status');
    const payuTxnid = params.get('payu_txnid');
    const payuCode = params.get('payu_code');
    if (!payuStatus && !payuTxnid) return;

    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, '', cleanUrl);

    const dedupeKey = payuTxnid || `no_txn_${payuStatus}`;
    if (handledRedirectTxnRef.current === dedupeKey) return;
    handledRedirectTxnRef.current = dedupeKey;

    if (!payuTxnid) {
      if (payuCode === 'INSUFFICIENT_FUNDS') {
        notify(INSUFFICIENT_BANK_FUNDS_MESSAGE, 'error');
      } else if (payuStatus === 'cancelled') {
        notify('Deposit cancelled before bank confirmation. Your wallet was not updated.', 'info');
      } else if (payuStatus !== 'success') {
        notify('UPI deposit did not complete. Your wallet balance was not updated.', 'error');
      }
      return;
    }

    void checkPayUTransactionStatus(payuTxnid)
      .then(async (statusRes) => {
        if (statusRes.status === 'Completed' && !statusRes.credited) {
          await handlePaymentOutcome({
            status: 'Completed',
            amount: statusRes.amount || 0,
            paymentMethod: 'PayU UPI',
            referenceId: statusRes.referenceId || generateReferenceId('TOP'),
            gatewayOrderId: statusRes.txnid,
            gatewayPaymentId: statusRes.mihpayid,
          });
          return;
        }
        if (statusRes.status === 'Cancelled') {
          await handlePaymentOutcome({
            status: 'Failed',
            amount: statusRes.amount || 0,
            paymentMethod: 'PayU UPI',
            referenceId: statusRes.referenceId || generateReferenceId('CNC'),
            gatewayOrderId: statusRes.txnid,
            gatewayPaymentId: statusRes.mihpayid,
            failureCode: statusRes.failureCode || 'USER_CANCELLED',
            cancelled: true,
            reason:
              statusRes.message ||
              'Payment cancelled before bank confirmation. Your wallet balance was not updated.',
          });
          return;
        }
        if (statusRes.status === 'Failed') {
          await handlePaymentOutcome({
            status: 'Failed',
            amount: statusRes.amount || 0,
            paymentMethod: 'PayU UPI',
            referenceId: statusRes.referenceId || generateReferenceId('FLD'),
            gatewayOrderId: statusRes.txnid,
            gatewayPaymentId: statusRes.mihpayid,
            failureCode:
              statusRes.failureCode ||
              (payuCode === 'INSUFFICIENT_FUNDS' ? 'INSUFFICIENT_FUNDS' : 'BANK_DECLINED'),
            reason:
              statusRes.failureCode === 'INSUFFICIENT_FUNDS' ||
              payuCode === 'INSUFFICIENT_FUNDS' ||
              isInsufficientFundsMessage(statusRes.message)
                ? INSUFFICIENT_BANK_FUNDS_MESSAGE
                : statusRes.message ||
                  'UPI deposit failed. Your wallet balance was not updated.',
          });
          return;
        }
        if (statusRes.status === 'Pending') {
          await handlePaymentOutcome({
            status: 'Pending',
            amount: statusRes.amount || 0,
            paymentMethod: 'PayU UPI',
            referenceId: statusRes.referenceId || generateReferenceId('PND'),
            gatewayOrderId: statusRes.txnid,
            gatewayPaymentId: statusRes.mihpayid,
            reason:
              statusRes.message ||
              'Awaiting confirmation from your bank & UPI app. Your wallet balance was not changed.',
          });
        }
      })
      .catch((err) => {
        notify(
          err instanceof Error
            ? err.message
            : 'Could not verify PayU callback status. Your wallet was not updated.',
          'error'
        );
      });
  }, [firebaseUser, handlePaymentOutcome, notify, userProfile]);

  const handleBbpsOutcome = useCallback(
    async ({ outcome, bill }: BbpsOutcomePayload): Promise<boolean> => {
      if (outcome.status === 'Completed') {
        const ok = await debitWalletBalance(bill.totalPayable);
        if (!ok) return false;
      }

      const record = await persistOwnerReceipt({
        referenceId: outcome.bbpsRefId,
        type: 'bill',
        title: bill.billerName,
        counterparty: `${bill.bbpsBillerId} · ${bill.consumerId}`,
        subtitle: outcome.message || bill.billPeriod,
        amount: bill.totalPayable,
        direction: 'debit',
        status: outcome.status,
        paymentMethod: 'U2Pay Wallet · BBPS',
        gatewayOrderId: outcome.fetchRefId,
        gatewayPaymentId: outcome.approvalRef,
      });

      if (outcome.status === 'Completed') {
        showReceipt(record);
        if (authToken) {
          void recordCommission(authToken, {
            serviceType: 'bbps',
            referenceId: outcome.bbpsRefId,
            billerOrService: bill.billerName,
            transactionAmount: bill.totalPayable,
          })
            .then((res) => {
              if (res?.retailerCommission) {
                notify(
                  `Bill cleared! Commission earned: +₹${res.retailerCommission.commissionAmount.toFixed(2)}`,
                  'success'
                );
              }
            })
            .catch(() => null);
        }
      }
      return true;
    },
    [authToken, debitWalletBalance, notify, persistOwnerReceipt, showReceipt]
  );

  const handleReevaluateRecharge = useCallback(
    async (referenceId: string) => {
      if (!firebaseUser) return;
      const token = authToken || (await firebaseUser.getIdToken().catch(() => '')) || '';
      if (!token) return;

      try {
        const result = await fetchRechargeStatus(token, referenceId);
        const updatedStatus = result.transaction.status;
        const subtitle = result.transaction.subtitle;

        // If the status has transitioned from Pending -> Success or Failed
        if (updatedStatus !== 'Pending') {
          // 1. Update user's receipt in Firestore
          const receiptDocRef = doc(db, 'users', firebaseUser.uid, 'receipts', referenceId);
          await updateDoc(receiptDocRef, {
            status: updatedStatus,
            subtitle,
            reevaluatedAtMs: result.transaction.reevaluatedAtMs || Date.now(),
            ...(typeof result.transaction.refunded === 'boolean'
              ? { refunded: result.transaction.refunded }
              : {}),
          }).catch(() => null);

          // 2. Update top-level mobile_recharges table
          const topDocRef = doc(db, 'mobile_recharges', referenceId);
          await updateDoc(topDocRef, {
            status: updatedStatus,
            subtitle,
            reevaluatedAtMs: result.transaction.reevaluatedAtMs || Date.now(),
            ...(typeof result.transaction.refunded === 'boolean'
              ? { refunded: result.transaction.refunded }
              : {}),
          }).catch(() => null);

          // 3. If failed & refunded, credit back to user balance
          if (updatedStatus === 'Failed' && result.transaction.refunded) {
            const userRef = doc(db, 'users', firebaseUser.uid);
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(userRef);
              if (!snap.exists()) return;
              const currentBal = Number(snap.data().balance) || 0;
              tx.update(userRef, {
                balance: Math.round((currentBal + result.transaction.amount) * 100) / 100,
                updatedAt: serverTimestamp(),
              });
            }).catch(() => null);
            notify(
              `Recharge failed after 24h SLA. ${formatMoney(result.transaction.amount, baseCurrency)} refunded to wallet.`,
              'info'
            );
          } else if (updatedStatus === 'Success' || updatedStatus === 'Completed') {
            notify(
              `Recharge confirmed by operator! Status updated to Success.`,
              'success'
            );
          }

          // Refresh active receipt if currently open
          setActiveReceipt((prev) =>
            prev && prev.referenceId === referenceId
              ? {
                  ...prev,
                  status: updatedStatus,
                  subtitle,
                  reevaluatedAtMs: result.transaction.reevaluatedAtMs || Date.now(),
                  refunded: result.transaction.refunded,
                }
              : prev
          );
        } else {
          notify(
            `Awaiting operator confirmation (~${Math.ceil(result.remainingMs / (60 * 1000))}m remaining in 24h window).`,
            'info'
          );
        }
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Could not re-evaluate recharge status.',
          'error'
        );
      }
    },
    [authToken, baseCurrency, firebaseUser, notify]
  );

  // Periodic 24-hour Pending Recharge Re-Evaluation Worker
  useEffect(() => {
    if (!firebaseUser || !authToken || authFlowInProgress) return;
    let cancelled = false;

    const checkPendingRecharges = async () => {
      const pendingRecharges = receipts.filter(
        (r) => r.type === 'recharge' && r.status === 'Pending'
      );
      if (pendingRecharges.length === 0) return;

      try {
        const payload = pendingRecharges.map((r) => ({
          referenceId: r.referenceId,
          mobileNumber: r.counterparty,
          operator: r.title.replace(/\s+Recharge$/i, ''),
          planLabel: r.subtitle,
          amount: r.amount,
          createdAtMs: Date.parse(r.timestamp) || Date.now(),
          reevaluateAtMs: r.reevaluateAtMs,
          technicalErrorCode: r.technicalErrorCode,
        }));

        const result = await reevaluatePendingRecharges(authToken, payload);
        if (cancelled || !result.transitioned || result.transitioned.length === 0) return;

        for (const job of result.transitioned) {
          const matchingReceipt = receipts.find(
            (r) => r.referenceId === job.referenceId && r.status === 'Pending'
          );
          if (!matchingReceipt) continue;

          const nextStatus = job.status;
          const subtitle = job.subtitle;

          // 1. Update user receipt
          const receiptDocRef = doc(db, 'users', firebaseUser.uid, 'receipts', job.referenceId);
          await updateDoc(receiptDocRef, {
            status: nextStatus,
            subtitle,
            reevaluatedAtMs: job.reevaluatedAtMs || Date.now(),
            ...(typeof job.refunded === 'boolean' ? { refunded: job.refunded } : {}),
          }).catch(() => null);

          // 2. Update mobile_recharges doc
          const topDocRef = doc(db, 'mobile_recharges', job.referenceId);
          await updateDoc(topDocRef, {
            status: nextStatus,
            subtitle,
            reevaluatedAtMs: job.reevaluatedAtMs || Date.now(),
            ...(typeof job.refunded === 'boolean' ? { refunded: job.refunded } : {}),
          }).catch(() => null);

          // 3. If failed & refunded, credit back wallet balance
          if (nextStatus === 'Failed' && job.refunded) {
            const userRef = doc(db, 'users', firebaseUser.uid);
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(userRef);
              if (!snap.exists()) return;
              const currentBal = Number(snap.data().balance) || 0;
              tx.update(userRef, {
                balance: Math.round((currentBal + job.amount) * 100) / 100,
                updatedAt: serverTimestamp(),
              });
            }).catch(() => null);

            notify(
              `Pending recharge of ₹${job.amount} for ${job.mobileNumber} failed after 24h SLA. ₹${job.amount} has been refunded to your wallet.`,
              'info'
            );
          } else if (nextStatus === 'Success' || nextStatus === 'Completed') {
            notify(
              `Pending recharge of ₹${job.amount} for ${job.mobileNumber} confirmed by operator! Status updated to Success.`,
              'success'
            );
          }
        }
      } catch (err) {
        console.warn('Recharge re-evaluation background check error:', err);
      }
    };

    void checkPendingRecharges();
    const intervalId = window.setInterval(checkPendingRecharges, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [authFlowInProgress, authToken, firebaseUser, notify, receipts]);

  const refreshBalance = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
      if (snap.exists()) {
        const b = Number(snap.data().balance);
        if (Number.isFinite(b)) setBalance(b);
      }
    } catch {
      // silent
    }
  }, [firebaseUser]);

  const handleRefreshAdminRole = useCallback(async (): Promise<{
    token: string;
    role: UserRole;
    error?: string;
  }> => {
    const currentUser = firebaseUser || auth.currentUser;
    if (!currentUser) {
      return { token: '', role: 'user', error: 'Please sign in again.' };
    }
    const synced = await syncBackendRole(currentUser, 'admin');
    setActiveRole(synced.role);
    setRoleReady(true);
    return synced;
  }, [firebaseUser, syncBackendRole]);

  const handleChangeRole = useCallback(
    async (nextRole: UserRole) => {
      setRoleReady(false);
      setActiveRole(nextRole);
      const currentUser = firebaseUser || auth.currentUser;
      if (!currentUser) return;
      try {
        const token = await currentUser.getIdToken(true);
        setAuthToken(token);
        await setRbacRole(token, nextRole);
        const userDocRef = doc(db, 'users', currentUser.uid);
        const snap = await getDoc(userDocRef);
        if (snap.exists()) {
          await updateDoc(userDocRef, {
            role: nextRole,
            roleSelected: true,
            roleAssignedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        setRoleReady(true);
        notify(`Signed in with ${nextRole.toUpperCase()} interface`, 'success');
      } catch (err) {
        console.error('Role update error:', err);
        setRoleReady(true);
        if (nextRole === 'admin') {
          setActiveRole('user');
          throw err;
        }
        notify(`Viewing in ${nextRole.toUpperCase()} mode`, 'info');
      }
    },
    [firebaseUser, notify]
  );

  // Ensure live FX rates are loaded if saved display currency is USD or EUR
  useEffect(() => {
    if (currencyCode === 'INR' || fxRates[currencyCode] !== undefined) return;
    let active = true;
    setIsConvertingCurrency(true);
    fetchLiveExchangeRates('INR')
      .then((data) => {
        if (active) {
          setFxRates(data.rates);
        }
      })
      .catch(() => {
        if (active) {
          setCurrencyCode('INR');
        }
      })
      .finally(() => {
        if (active) {
          setIsConvertingCurrency(false);
        }
      });
    return () => {
      active = false;
    };
  }, [currencyCode, fxRates]);

  const handleChangeCurrency = useCallback(
    async (next: CurrencyCode) => {
      const previous = currencyCode;
      setCurrencyCode(next);

      if (next !== 'INR') {
        setIsConvertingCurrency(true);
      }

      try {
        const fx = await fetchLiveExchangeRates('INR', true);
        setFxRates(fx.rates);
      } catch (err) {
        if (next !== 'INR' && fxRates[next] === undefined) {
          setCurrencyCode(previous);
          notify(
            err instanceof Error
              ? err.message
              : 'Could not fetch live exchange rates right now.',
            'error'
          );
          setIsConvertingCurrency(false);
          return;
        }
      } finally {
        setIsConvertingCurrency(false);
      }

      if (!firebaseUser) return;
      try {
        await updateDoc(doc(db, 'users', firebaseUser.uid), {
          currency: next,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Could not save currency preference:', err);
      }
    },
    [currencyCode, firebaseUser, fxRates, notify]
  );

  const handleAuthFlowChange = useCallback(
    (inProgress: boolean, pendingRole?: UserRole) => {
      if (pendingRole) {
        pendingRoleRef.current = pendingRole;
      } else if (!inProgress) {
        pendingRoleRef.current = null;
      }
      setAuthFlowInProgress(inProgress);
    },
    []
  );

  const handleSignOut = useCallback(async () => {
    setIsSigningOut(true);
    try {
      const currentUser = auth.currentUser;
      const activeToken = authToken || (currentUser ? await currentUser.getIdToken().catch(() => '') : '');

      // 1. Clear admin/role privilege in Firestore database while still authenticated
      if (currentUser) {
        try {
          await updateDoc(doc(db, 'users', currentUser.uid), {
            role: 'user',
            roleSelected: false,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn('Could not clear role in Firestore database during logout:', err);
        }
      }

      // 2. Explicitly invoke backend sign-out to revoke admin privilege, terminate server session, revoke bearer token, and clear HttpOnly cookies
      if (activeToken) {
        try {
          await signoutRbac(activeToken);
        } catch (err) {
          console.warn('Backend sign-out request failed, continuing local teardown:', err);
        }
      }

      // 3. Sign out of Firebase Auth so SDK clears its persistence state cleanly
      await signOut(auth);

      // 4. Revoke all accessible session cookies across paths/domains and purge client-side storage + Firebase IndexedDB
      try {
        localStorage.clear();
        sessionStorage.clear();

        const cookieNames = new Set(['session', 'u2pay_session', '__session']);
        document.cookie.split(';').forEach((c) => {
          const eqPos = c.indexOf('=');
          const name = (eqPos > -1 ? c.slice(0, eqPos) : c).trim();
          if (name) cookieNames.add(name);
        });

        const expired = new Date(0).toUTCString();
        const hostname = window.location.hostname;
        cookieNames.forEach((name) => {
          document.cookie = `${name}=;expires=${expired};path=/`;
          if (hostname) {
            document.cookie = `${name}=;expires=${expired};path=/;domain=${hostname}`;
          }
        });

        if (typeof window !== 'undefined' && 'indexedDB' in window) {
          window.indexedDB.deleteDatabase('firebaseLocalStorageDb');
        }
      } catch {
        // ignore storage/cookie cleanup errors in restricted environments
      }

      // 5. Reset all session and application state
      pendingRoleRef.current = null;
      promoWelcomeAttemptedRef.current = null;
      setAuthFlowInProgress(false);
      setFirebaseUser(null);
      setUserProfile(null);
      setActiveRole('user');
      setAuthToken('');
      setBalance(0);
      setPromoBalance(0);
      setPromoId('');
      setPromoStatus('none');
      setPromoExpiresAtMs(0);
      setCurrencyCode('INR');
      setFxRates({ INR: 1 });
      setIsConvertingCurrency(false);
      setIsBalanceHidden(true);
      setReceipts([]);
      setContacts([]);
      setRequests([]);
      setActiveModal(null);
      setActiveReceipt(null);
      setIsNewConfirmation(false);
      setBillCategory(null);
      setDrawerOpen(false);
      setLocationPickerOpen(false);
      setDetectedLocation(null);
      if (authResolverRef.current) {
        authResolverRef.current(false);
        authResolverRef.current = null;
      }
      setAuthModalState({ isOpen: false, mode: 'verify', request: null });
      setSecuritySummary({ hasPin: false, biometricEnrolled: false });

      notify('Logged out successfully. Admin privilege revoked and session cleared.', 'success');
    } catch {
      notify('Could not sign out right now.', 'error');
    } finally {
      setIsSigningOut(false);
    }
  }, [authToken, notify]);

  const serviceTiles = useMemo(
    () => [
      {
        label: 'Electricity',
        icon: Zap,
        tint: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 special:bg-amber-100/75',
        action: () => {
          setBillCategory('electricity');
          setActiveModal('bills');
        },
      },
      {
        label: 'Water',
        icon: Droplets,
        tint: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300 special:bg-sky-100/75',
        action: () => {
          setBillCategory('water');
          setActiveModal('bills');
        },
      },
      {
        label: 'Piped Gas',
        icon: Flame,
        tint: 'bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-300 special:bg-orange-100/75',
        action: () => {
          setBillCategory('gas');
          setActiveModal('bills');
        },
      },
      {
        label: 'DTH',
        icon: Tv,
        tint: 'bg-purple-50 text-purple-600 dark:bg-purple-500/15 dark:text-purple-300 special:bg-purple-100/75',
        action: () => {
          setBillCategory('dth');
          setActiveModal('bills');
        },
      },
      {
        label: 'Broadband',
        icon: Wifi,
        tint: 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/75',
        action: () => {
          setBillCategory('broadband');
          setActiveModal('bills');
        },
      },
      {
        label: 'Travel',
        icon: Plane,
        tint: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-500/15 dark:text-cyan-300 special:bg-cyan-100/75',
        action: () => setActiveModal('travel'),
      },
      {
        label: 'Requests',
        icon: HandCoins,
        tint: 'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
        action: () => setActiveModal('requests'),
      },
      {
        label: 'Fees',
        icon: GraduationCap,
        tint: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300 special:bg-rose-100/75',
        action: () => setActiveModal('fees'),
      },
    ],
    []
  );

  if (!authReady || isSigningOut) {
    return (
      <div className="w-full min-h-full y2p-backdrop flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-3 border-[#4F46E5]/25 border-t-[#4F46E5] animate-spin" />
      </div>
    );
  }

  if (!firebaseUser || !userProfile || authFlowInProgress) {
    return (
      <AuthGate
        onRoleSelectedAndSignedIn={handleChangeRole}
        onAuthFlowChange={handleAuthFlowChange}
      />
    );
  }

  return (
    <div className="w-full min-h-full y2p-backdrop flex items-stretch justify-center">
      <div className="relative w-full max-w-md min-h-full y2p-shell flex flex-col pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
        {/* Sticky Minimal Header */}
        <header className="sticky top-0 z-30 y2p-header border-b px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            className="min-h-[44px] min-w-[44px] -ml-1 rounded-2xl y2p-soft border flex items-center justify-center y2p-text hover:opacity-85 active:scale-95 transition-all"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="text-center min-w-0">
            <span className="text-base font-extrabold tracking-tight y2p-brand-ink">
              U<span className="text-[#10B981]">2</span>Pay
            </span>
          </div>

          <button
            type="button"
            onClick={() => setActiveModal('qr')}
            aria-label="Open QR scanner camera"
            className="min-h-[44px] min-w-[44px] -mr-1 rounded-2xl y2p-soft border flex items-center justify-center y2p-text hover:opacity-85 active:scale-95 transition-all"
          >
            <QrCode className="w-5 h-5 text-[#4F46E5] dark:text-indigo-300" />
          </button>
        </header>

        {/* PWA In-App Install Prompt Banner */}
        <PWAInstallBanner onOpenInstallModal={() => setActiveModal('install_app')} />

        {/* Main Content: Strictly isolated screens by role */}
        <main className="flex-1 px-4 pt-5 pb-10 space-y-6">
          {/* Role Screen 1: Admin Portal */}
          {activeRole === 'admin' && (
            <AdminPortal
              authToken={authToken}
              roleReady={roleReady}
              onRefreshRole={handleRefreshAdminRole}
              onNotify={notify}
              onLogout={() => void handleSignOut()}
            />
          )}

          {/* Role Screen 2: Distributor Hub */}
          {activeRole === 'distributor' && (
            <DistributorHub
              authToken={authToken}
              distributorBalance={balance}
              onRefreshBalance={() => void refreshBalance()}
              onNotify={notify}
            />
          )}

          {/* Role Screen 3: Retailer Terminal */}
          {activeRole === 'retailer' && (
            <RetailerTerminal
              authToken={authToken}
              userProfile={userProfile}
              balance={balance}
              currency={baseCurrency}
              onOpenModal={setActiveModal}
              onOpenBillCategory={(category) => {
                setBillCategory(category);
                setActiveModal('bills');
              }}
              onRefreshBalance={() => void refreshBalance()}
              onNotify={notify}
            />
          )}

          {/* Role Screen 4: End User Interface (Reverted to original structure) */}
          {activeRole === 'user' && (
            <>
              {/* Personalized Greeting */}
              <div className="min-w-0">
                <h1 className="text-2xl font-extrabold tracking-tight y2p-text truncate">
                  Hello {userProfile.firstName}
                </h1>
              </div>

              {/* Hero Wallet Card */}
              <WalletCard
                balance={convertedBalance ?? balance}
                baseBalance={balance}
                exchangeRate={activeFxRate}
                isConvertingCurrency={isConvertingCurrency || convertedBalance === null}
                currency={currency}
                isBalanceHidden={isBalanceHidden}
                handle={userProfile.handle}
                onToggleHide={() => setIsBalanceHidden((v) => !v)}
                onAddMoney={() => setActiveModal('add_money')}
                onChangeCurrency={(code) => void handleChangeCurrency(code)}
                onCopyHandle={() => void handleCopy(userProfile.handle, 'Wallet handle')}
                onOpenMyQr={() => setActiveModal('my_qr')}
              />

              {/* Quick Actions */}
              <section aria-label="Quick Actions">
                <div className="grid grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setActiveModal('p2p')}
                    className="y2p-card y2p-card-interactive rounded-2xl py-3.5 px-2 flex flex-col items-center gap-2 active:scale-95 transition-all"
                  >
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/20 special:bg-indigo-100/80 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center">
                      <SendHorizontal className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-bold y2p-text whitespace-nowrap">
                      Send
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveModal('qr')}
                    className="y2p-card y2p-card-interactive rounded-2xl py-3.5 px-2 flex flex-col items-center gap-2 active:scale-95 transition-all"
                  >
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-500/20 special:bg-emerald-100/80 text-[#10B981] dark:text-emerald-300 flex items-center justify-center">
                      <ScanLine className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-bold y2p-text whitespace-nowrap">
                      Scan QR
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveModal('recharge')}
                    className="y2p-card y2p-card-interactive rounded-2xl py-3.5 px-2 flex flex-col items-center gap-2 active:scale-95 transition-all"
                  >
                    <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/20 special:bg-sky-100/80 text-sky-600 dark:text-sky-300 flex items-center justify-center">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-bold y2p-text whitespace-nowrap">
                      Recharge
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveModal('my_qr')}
                    className="y2p-card y2p-card-interactive rounded-2xl py-3.5 px-2 flex flex-col items-center gap-2 active:scale-95 transition-all"
                  >
                    <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-500/20 special:bg-purple-100/80 text-purple-600 dark:text-purple-300 flex items-center justify-center">
                      <QrCode className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-bold y2p-text whitespace-nowrap">
                      My QR
                    </span>
                  </button>
                </div>
              </section>

              {/* Services Hub (BBPS Bills, Travel, Requests, Fees) */}
              <section aria-label="Services">
                <div className="flex items-center justify-between mb-3 px-0.5">
                  <h2 className="text-sm font-bold y2p-text">Bills & Services</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setBillCategory(null);
                      setActiveModal('bills');
                    }}
                    className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline"
                  >
                    All BBPS
                  </button>
                </div>

                <div className="y2p-card rounded-3xl p-4 grid grid-cols-4 gap-y-4 gap-x-2">
                  {serviceTiles.map((tile) => {
                    const Icon = tile.icon;
                    return (
                      <button
                        key={tile.label}
                        type="button"
                        onClick={tile.action}
                        className="flex flex-col items-center gap-1.5 group active:scale-95 transition-transform"
                      >
                        <div
                          className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-105 ${tile.tint}`}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <span className="text-[11px] font-semibold y2p-text-secondary text-center leading-tight">
                          {tile.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Interactive 3D Virtual U2Pay Card */}
              <section aria-label="Virtual Card">
                <FlipCard
                  cardholderName={userProfile.displayName}
                  userId={userProfile.uid}
                  userEmail={userProfile.email}
                  userHandle={userProfile.handle}
                  cardNumber={userVirtualCard?.fullNumber}
                  maskedNumber={userVirtualCard?.maskedNumber}
                  expiry={userVirtualCard?.expiry}
                  cvv={userVirtualCard?.cvv}
                  onCopy={(value, label, copied) => void handleCopy(value, label, copied)}
                />
              </section>
            </>
          )}
        </main>

        {/* Slide-Out Side Drawer */}
        <SideDrawer
          isOpen={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          userProfile={userProfile}
          activeRole={activeRole}
          onChangeRole={(role) => void handleChangeRole(role)}
          theme={theme}
          onChangeTheme={setTheme}
          onUpdatePhone={handleUpdateMyPhone}
          onOpenCommunityPocket={() => setActiveModal('community_pocket')}
          onOpenSavedItems={() => setActiveModal('saved_items')}
          onOpenShareApp={() => setActiveModal('share_app')}
          onOpenHistory={() => setActiveModal('history')}
          onOpenFeedback={() => setActiveModal('feedback')}
          onOpenSecurity={handleOpenSecuritySettings}
          securitySubtitle={
            securitySummary.biometricEnrolled
              ? 'Fingerprint & PIN active'
              : securitySummary.hasPin
                ? `${securitySummary.pinLength || 4}-digit PIN active`
                : 'Set up PIN & fingerprint'
          }
          onSignOut={() => void handleSignOut()}
        />

        {/* Add Money Sheet */}
        <AddMoneySheet
          isOpen={activeModal === 'add_money'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          userProfile={userProfile}
          onPaymentOutcome={handlePaymentOutcome}
        />

        {/* P2P Transfer Sheet (Real synced & recent contacts only) */}
        <P2PTransfer
          isOpen={activeModal === 'p2p'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          currentUid={firebaseUser.uid}
          currentUserPhone={userProfile.phone}
          authToken={authToken}
          contacts={contacts}
          onSaveContact={handleSaveContact}
          onUpdateMyPhone={handleUpdateMyPhone}
          onSendTransfer={(payload) => handleAtomicTransfer(payload, 'p2p')}
          onSendUpiFromWallet={handleWalletUpiPhoneTransfer}
          onAuthorizeTransfer={authorizeTransaction}
        />

        {/* Personal QR Display */}
        <MyQrSheet
          isOpen={activeModal === 'my_qr'}
          onClose={() => setActiveModal(null)}
          userProfile={userProfile}
          currency={baseCurrency}
          onCopy={(value, label) => void handleCopy(value, label)}
          onOpenScanner={() => setActiveModal('qr')}
        />

        {/* QR Scanner Overlay */}
        <QrScannerOverlay
          isOpen={activeModal === 'qr'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          currentUid={firebaseUser.uid}
          onOpenMyQr={() => setActiveModal('my_qr')}
          onConfirmQrPay={(payload) => handleAtomicTransfer(payload, 'qr')}
          onConfirmUniversalWalletPay={handleUniversalQrWalletPay}
        />

        {/* Mobile Recharge Modal */}
        <MobileRechargeModal
          isOpen={activeModal === 'recharge'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          onOpenAddMoney={() => setActiveModal('add_money')}
          onConfirmRecharge={async ({
            mobile,
            operator,
            plan,
            simulateTechnicalError,
          }: {
            mobile: string;
            operator: OperatorInfo;
            plan: RechargePlan;
            simulateTechnicalError?: boolean;
          }) => {
            const formattedMobile = mobile.startsWith('+') ? mobile : `+91 ${mobile}`;
            const refId = generateReferenceId('RCH');
            const token = authToken || (await firebaseUser.getIdToken().catch(() => '')) || '';

            // SYSTEM LOGIC RULE 1: Verify balance first.
            // If insufficient, set status to 'Failed' without debiting funds.
            if (balance < plan.price) {
              const failedReceipt = await persistOwnerReceipt({
                referenceId: refId,
                type: 'recharge',
                title: `${operator.name} Recharge`,
                counterparty: formattedMobile,
                subtitle: `Failed · Insufficient balance (${formatMoney(balance, baseCurrency)} < ${formatMoney(plan.price, baseCurrency)})`,
                amount: plan.price,
                direction: 'debit',
                status: 'Failed',
                paymentMethod: 'U2Pay Wallet',
                technicalErrorCode: 'INSUFFICIENT_BALANCE',
              });

              // Log failed recharge balance check with backend
              if (token) {
                await processMobileRecharge(token, {
                  referenceId: refId,
                  mobileNumber: formattedMobile,
                  operator: operator.name,
                  circle: operator.circle,
                  planLabel: `${plan.data} · ${plan.validity}`,
                  amount: plan.price,
                  walletBalance: balance,
                  walletDebited: false,
                  simulateTechnicalError: false,
                }).catch(() => null);
              }

              showReceipt(failedReceipt);
              notify(
                `Recharge failed: insufficient wallet balance (${formatMoney(balance, baseCurrency)} < ${formatMoney(plan.price, baseCurrency)}).`,
                'error'
              );
              return false;
            }

            // SYSTEM LOGIC RULE 2: If balance is sufficient, proceed with device authentication & wallet debit
            const authorized = await authorizeTransaction({
              title: `${operator.name} Recharge`,
              subtitle: `${formattedMobile} · ${plan.data} · ${plan.validity}`,
              amount: plan.price,
              currency: baseCurrency,
              category: 'recharge',
            });
            if (!authorized) {
              notify('Recharge authentication cancelled.', 'info');
              return false;
            }

            const debited = await debitWalletBalance(plan.price);
            if (!debited) {
              notify('Failed to debit wallet balance. Please try again.', 'error');
              return false;
            }

            // SYSTEM LOGIC RULE 3: Process recharge with operator engine.
            // If a technical error occurs (network drop, gateway timeout, 5xx, or simulated error),
            // set status to 'Pending' with a 24-hour SLA re-evaluation window.
            try {
              let rechargeResult: ProcessRechargeResult | null = null;
              if (token) {
                rechargeResult = await processMobileRecharge(token, {
                  referenceId: refId,
                  mobileNumber: formattedMobile,
                  operator: operator.name,
                  circle: operator.circle,
                  planLabel: `${plan.data} · ${plan.validity}`,
                  amount: plan.price,
                  walletBalance: balance,
                  walletDebited: true,
                  simulateTechnicalError: Boolean(simulateTechnicalError),
                }).catch((err) => {
                  console.warn('Recharge operator gateway technical delay:', err);
                  return null;
                });
              }

              const isPending =
                simulateTechnicalError ||
                !rechargeResult ||
                rechargeResult.status === 'Pending';

              if (isPending) {
                const reevalAt = Date.now() + 24 * 60 * 60 * 1000;
                const pendingReceipt = await persistOwnerReceipt({
                  referenceId: refId,
                  type: 'recharge',
                  title: `${operator.name} Recharge`,
                  counterparty: formattedMobile,
                  subtitle:
                    rechargeResult?.message ||
                    'Awaiting operator confirmation. Will re-evaluate in 24 hours.',
                  amount: plan.price,
                  direction: 'debit',
                  status: 'Pending',
                  paymentMethod: 'U2Pay Wallet',
                  reevaluateAtMs: reevalAt,
                  technicalErrorCode:
                    rechargeResult?.transaction?.technicalErrorCode ||
                    'OPERATOR_GATEWAY_TIMEOUT',
                });

                showReceipt(pendingReceipt);
                notify(
                  'Technical error during telecom processing. Status set to Pending with a 24-hour operator resolution window.',
                  'info'
                );
                return true;
              }

              if (rechargeResult?.status === 'Success') {
                const successReceipt = await persistOwnerReceipt({
                  referenceId: refId,
                  type: 'recharge',
                  title: `${operator.name} Recharge`,
                  counterparty: formattedMobile,
                  subtitle: `${operator.circle} · ${plan.data} · ${plan.validity}`,
                  amount: plan.price,
                  direction: 'debit',
                  status: 'Success',
                  paymentMethod: 'U2Pay Wallet',
                });
                showReceipt(successReceipt);
                notify('Mobile recharge successful!', 'success');
                return true;
              }

              // In case operator rejected right after dispatch, refund wallet balance
              const userRef = doc(db, 'users', firebaseUser.uid);
              await runTransaction(db, async (tx) => {
                const snap = await tx.get(userRef);
                if (!snap.exists()) return;
                const currentBal = Number(snap.data().balance) || 0;
                tx.update(userRef, {
                  balance: Math.round((currentBal + plan.price) * 100) / 100,
                  updatedAt: serverTimestamp(),
                });
              }).catch(() => null);

              const failedReceipt = await persistOwnerReceipt({
                referenceId: refId,
                type: 'recharge',
                title: `${operator.name} Recharge`,
                counterparty: formattedMobile,
                subtitle: rechargeResult?.message || 'Operator rejected recharge request.',
                amount: plan.price,
                direction: 'debit',
                status: 'Failed',
                paymentMethod: 'U2Pay Wallet',
                refunded: true,
                technicalErrorCode:
                  rechargeResult?.transaction?.technicalErrorCode || 'OPERATOR_DECLINED',
              });
              showReceipt(failedReceipt);
              notify(
                rechargeResult?.message
                  ? `${rechargeResult.message} Amount refunded to wallet.`
                  : 'Recharge declined by operator. Amount refunded to wallet.',
                'error'
              );
              return false;
            } catch (err) {
              const reevalAt = Date.now() + 24 * 60 * 60 * 1000;
              const pendingReceipt = await persistOwnerReceipt({
                referenceId: refId,
                type: 'recharge',
                title: `${operator.name} Recharge`,
                counterparty: formattedMobile,
                subtitle: 'Technical error during operator dispatch. Re-evaluating after 24 hours.',
                amount: plan.price,
                direction: 'debit',
                status: 'Pending',
                paymentMethod: 'U2Pay Wallet',
                reevaluateAtMs: reevalAt,
                technicalErrorCode: 'CLIENT_NETWORK_TIMEOUT',
              });
              showReceipt(pendingReceipt);
              notify(
                'Technical error encountered. Transaction set to Pending with 24-hour SLA re-evaluation.',
                'info'
              );
              return true;
            }
          }}
        />

        {/* BBPS Utility Bills */}
        <UtilityBills
          isOpen={activeModal === 'bills'}
          onClose={() => {
            setActiveModal(null);
            setBillCategory(null);
          }}
          initialCategory={billCategory}
          balance={balance}
          currency={baseCurrency}
          detectedLocation={detectedLocation}
          detectingLocation={detectingLocation}
          onOpenLocationPicker={() => setLocationPickerOpen(true)}
          onAuthorizePayment={authorizeTransaction}
          onBbpsOutcome={handleBbpsOutcome}
          onOpenAddMoney={() => setActiveModal('add_money')}
        />

        {/* Location Picker Sheet (overlays UtilityBills cleanly) */}
        <LocationPickerSheet
          isOpen={locationPickerOpen}
          onClose={() => setLocationPickerOpen(false)}
          currentLocation={detectedLocation}
          onSelectLocation={(loc) => {
            setDetectedLocation(loc);
            notify(`Location set to ${loc.city}, ${loc.state}`, 'success');
          }}
        />

        {/* Travel Hub */}
        <TravelHub
          isOpen={activeModal === 'travel'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          onBookTravel={({ option, origin, destination, travelDate }: {
            option: TravelOption;
            origin: string;
            destination: string;
            travelDate: string;
          }) => {
            void (async () => {
              const ok = await debitWalletBalance(option.price);
              if (!ok) return;
              const rec = await persistOwnerReceipt({
                referenceId: generateReferenceId('TRV'),
                type: 'travel',
                title: `${option.provider} (${option.code})`,
                counterparty:
                  option.type === 'hotels'
                    ? `${origin} · ${travelDate}`
                    : `${origin} → ${destination}`,
                subtitle: option.detail,
                amount: option.price,
                direction: 'debit',
                status: 'Completed',
                paymentMethod: 'U2Pay Wallet',
              });
              showReceipt(rec);
            })();
            return true;
          }}
        />

        {/* Payment Requests */}
        <PaymentRequests
          isOpen={activeModal === 'requests'}
          onClose={() => setActiveModal(null)}
          requests={requests}
          balance={balance}
          currency={baseCurrency}
          onCreateRequest={({ target, amount, reason }) => {
            void (async () => {
              const reqId = `req_${Date.now().toString(36)}_${Math.random()
                .toString(36)
                .slice(2, 6)}`;
              await setDoc(doc(db, 'users', firebaseUser.uid, 'requests', reqId), {
                ownerId: firebaseUser.uid,
                direction: 'outgoing',
                name: target.replace(/^@/, '').split('.')[0] || target,
                initials: getInitials(target.replace(/^@/, '')),
                handle: target.slice(0, 64),
                amount,
                reason: reason.slice(0, 80),
                status: 'pending',
                reminded: false,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              const rec = await persistOwnerReceipt({
                referenceId: generateReferenceId('REQ'),
                type: 'request_sent',
                title: `Requested from ${target}`,
                counterparty: target,
                subtitle: reason,
                amount,
                direction: 'info',
                status: 'Sent',
                paymentMethod: 'U2Pay Request',
              });
              showReceipt(rec);
            })();
          }}
          onPayRequest={async (req) => {
            const authorized = await authorizeTransaction({
              title: `Pay Request · ${req.name}`,
              subtitle: req.handle || req.reason,
              amount: req.amount,
              currency: baseCurrency,
              category: 'transfer',
            });
            if (!authorized) {
              notify('Payment authentication cancelled.', 'info');
              return false;
            }
            const ok = await debitWalletBalance(req.amount);
            if (!ok) return false;
            await updateDoc(doc(db, 'users', firebaseUser.uid, 'requests', req.id), {
              status: 'paid',
              updatedAt: serverTimestamp(),
            });
            const rec = await persistOwnerReceipt({
              referenceId: generateReferenceId('RQP'),
              type: 'request_paid',
              title: `Paid ${req.name}`,
              counterparty: req.handle,
              subtitle: req.reason,
              amount: req.amount,
              direction: 'debit',
              status: 'Paid',
              paymentMethod: 'U2Pay Wallet',
            });
            showReceipt(rec);
            return true;
          }}
          onDeclineRequest={(id) => {
            void updateDoc(doc(db, 'users', firebaseUser.uid, 'requests', id), {
              status: 'declined',
              updatedAt: serverTimestamp(),
            }).then(() => notify('Request declined', 'info'));
          }}
          onRemindRequest={(id) => {
            void updateDoc(doc(db, 'users', firebaseUser.uid, 'requests', id), {
              reminded: true,
              updatedAt: serverTimestamp(),
            }).then(() => notify('Reminder sent', 'success'));
          }}
        />

        {/* Fee Payments */}
        <FeePayments
          isOpen={activeModal === 'fees'}
          onClose={() => setActiveModal(null)}
          balance={balance}
          currency={baseCurrency}
          onPayFee={async ({ institution, referenceIdInput, amount }: {
            institution: FeeInstitution;
            referenceIdInput: string;
            amount: number;
          }) => {
            const authorized = await authorizeTransaction({
              title: institution.name,
              subtitle: `${institution.idLabel}: ${referenceIdInput}`,
              amount,
              currency: baseCurrency,
              category: 'bill',
            });
            if (!authorized) {
              notify('Fee payment authentication cancelled.', 'info');
              return false;
            }
            const ok = await debitWalletBalance(amount);
            if (!ok) return false;
            const rec = await persistOwnerReceipt({
              referenceId: generateReferenceId('FEE'),
              type: 'fee',
              title: institution.name,
              counterparty: `${institution.idLabel}: ${referenceIdInput}`,
              subtitle: institution.termLabel,
              amount,
              direction: 'debit',
              status: 'Completed',
              paymentMethod: 'U2Pay Wallet',
            });
            showReceipt(rec);
            return true;
          }}
        />

        {/* Simplified History */}
        <SimpleHistory
          isOpen={activeModal === 'history'}
          onClose={() => setActiveModal(null)}
          receipts={receipts}
          currency={baseCurrency}
          activeRole={activeRole}
          authToken={authToken}
          onSelectReceipt={(rec) => showReceipt(rec, false)}
        />

        {/* Community Pocket Shared Wallet */}
        <CommunityPocketModal
          isOpen={activeModal === 'community_pocket'}
          onClose={() => setActiveModal(null)}
          userProfile={userProfile}
          personalBalance={balance}
          currency={baseCurrency}
          onNotify={notify}
          onPersistReceipt={persistOwnerReceipt}
        />

        {/* Saved Items */}
        <SavedItemsModal
          isOpen={activeModal === 'saved_items'}
          onClose={() => setActiveModal(null)}
          ownerUid={firebaseUser.uid}
          currency={baseCurrency}
          onOpenAction={setActiveModal}
          onNotify={notify}
        />

        {/* Share App Modal */}
        <ShareAppModal
          isOpen={activeModal === 'share_app'}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />

        {/* Install / Download App Modal */}
        <InstallAppModal
          isOpen={activeModal === 'install_app'}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />

        {/* Feedback Modal */}
        <FeedbackModal
          isOpen={activeModal === 'feedback'}
          onClose={() => setActiveModal(null)}
          ownerUid={firebaseUser.uid}
          onNotify={notify}
        />

        {/* Contact Us */}
        <ContactSupport
          isOpen={activeModal === 'contact'}
          onClose={() => setActiveModal(null)}
          onNotify={notify}
        />

        {/* Receipt Confirmation Sheet */}
        <ReceiptSheet
          receipt={activeReceipt}
          currency={baseCurrency}
          onClose={() => setActiveReceipt(null)}
          onCopyRef={(refId) => void handleCopy(refId, 'Reference ID')}
          onReevaluateRecharge={handleReevaluateRecharge}
          isNewConfirmation={isNewConfirmation}
        />

        {/* Device-level Transaction Authentication Modal (PIN & Biometrics) */}
        <TransactionAuthModal
          isOpen={authModalState.isOpen}
          mode={authModalState.mode}
          uid={firebaseUser.uid}
          displayName={userProfile.displayName}
          email={userProfile.email}
          request={authModalState.request}
          onSuccess={handleAuthModalSuccess}
          onCancel={handleAuthModalCancel}
          onSecurityUpdated={setSecuritySummary}
        />

        {/* Native In-App Transaction Push Notifications Center */}
        <NativeNotificationsCenter
          isOpen={nativeNotifModalOpen}
          onClose={() => setNativeNotifModalOpen(false)}
          notifications={nativeNotifications}
          currency={baseCurrency}
          onClearAll={() => setNativeNotifications([])}
          onMarkAsRead={(id) =>
            setNativeNotifications((prev) =>
              prev.map((n) => (n.id === id ? { ...n, read: true } : n))
            )
          }
          onSelectNotification={(n) => {
            if (n.referenceId) {
              const matched = receipts.find((r) => r.referenceId === n.referenceId);
              if (matched) showReceipt(matched, false);
            }
          }}
        />

        <Toast toast={toast} onDismiss={() => setToast(null)} />
        <OfflineIndicator />
      </div>
    </div>
  );
}
