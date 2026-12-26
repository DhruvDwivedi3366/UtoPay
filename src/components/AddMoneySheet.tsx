import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  checkPayUTransactionStatus,
  createPayUOrder,
  fetchPaymentGatewayConfig,
  formatPayUErrorMessage,
  INSUFFICIENT_BANK_FUNDS_MESSAGE,
  isInsufficientFundsMessage,
  isSafeUpiIntentUrl,
  loadPayUBoltScript,
  triggerUpiAppIntent,
  verifyPayUPayment,
  type PaymentGatewayConfig,
  type UpiAppId,
} from '../lib/payu';
import type { CurrencyConfig, UserProfile } from '../types/wallet';
import { formatMoney, generateReferenceId } from '../utils/format';
import { SheetContainer } from './SheetContainer';

export interface TopUpOutcomePayload {
  status: 'Completed' | 'Pending' | 'Failed';
  amount: number;
  paymentMethod: string;
  referenceId: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  failureCode?: string;
  cancelled?: boolean;
  reason?: string;
}

interface AddMoneySheetProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  userProfile: UserProfile;
  onPaymentOutcome: (payload: TopUpOutcomePayload) => Promise<boolean | void>;
}

const PRESETS = [500, 1000, 1500, 2000, 2500, 3000] as const;
const MIN_DEPOSIT_AMOUNT = 1;
const MAX_DEPOSIT_AMOUNT = 100000;
const STATUS_POLL_INTERVAL_MS = 3000;

const UPI_OPTIONS: Array<{
  id: UpiAppId;
  name: string;
  subtitle: string;
  badgeText: string;
  badgeClass: string;
}> = [
  {
    id: 'phonepe',
    name: 'PhonePe',
    subtitle: 'Open PhonePe UPI intent & PayU verify',
    badgeText: 'Pe',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-100 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-400/25 special:bg-purple-500/15 special:text-purple-700 special:border-white/70',
  },
  {
    id: 'gpay',
    name: 'Google Pay',
    subtitle: 'Open Google Pay (TEZ) UPI intent',
    badgeText: 'G',
    badgeClass:
      'bg-blue-50 text-blue-600 border-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-400/25 special:bg-blue-500/15 special:text-blue-700 special:border-white/70',
  },
  {
    id: 'paytm',
    name: 'Paytm',
    subtitle: 'Open Paytm UPI app intent',
    badgeText: 'Pt',
    badgeClass:
      'bg-sky-50 text-sky-600 border-sky-100 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-400/25 special:bg-sky-500/15 special:text-sky-700 special:border-white/70',
  },
  {
    id: 'other_upi',
    name: 'Other UPI App',
    subtitle: 'BHIM, Amazon Pay, CRED, or enter UPI ID',
    badgeText: 'UPI',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-400/25 special:bg-emerald-500/15 special:text-emerald-700 special:border-white/70',
  },
];

type SheetStep = 'amount' | 'upi' | 'processing' | 'pending' | 'cancelled' | 'failed';

export function AddMoneySheet({
  isOpen,
  onClose,
  balance,
  currency,
  userProfile,
  onPaymentOutcome,
}: AddMoneySheetProps) {
  const [step, setStep] = useState<SheetStep>('amount');
  const [amountInput, setAmountInput] = useState<string>('1000');
  const [selectedUpi, setSelectedUpi] = useState<UpiAppId>('phonepe');
  const [customVpa, setCustomVpa] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [failureCode, setFailureCode] = useState<string | null>(null);
  const [gatewayConfig, setGatewayConfig] = useState<PaymentGatewayConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [activeTxnid, setActiveTxnid] = useState<string | null>(null);
  const [activeIntentUrl, setActiveIntentUrl] = useState<string | null>(null);
  const [activeGenericIntentUrl, setActiveGenericIntentUrl] = useState<string | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const settledTxnRef = useRef<string | null>(null);

  const rawParsed = Number(amountInput);
  const parsedAmount = Number.isFinite(rawParsed)
    ? Math.round(rawParsed * 100) / 100
    : 0;
  const selectedUpiMeta =
    UPI_OPTIONS.find((item) => item.id === selectedUpi) ?? UPI_OPTIONS[0];

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadGatewayConfig = useCallback(() => {
    let active = true;
    setLoadingConfig(true);
    fetchPaymentGatewayConfig()
      .then((cfg) => {
        if (active) setGatewayConfig(cfg);
      })
      .catch(() => {
        if (active) {
          setGatewayConfig({
            gateway: 'payu',
            payuConfigured: false,
            environment: 'test',
            merchantKey: null,
            supportedUpiApps: ['gpay', 'phonepe', 'paytm', 'other_upi'],
            webhookEndpoint: '/api/payments/payu/webhook',
          });
        }
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopPolling();
      return;
    }
    return loadGatewayConfig();
  }, [isOpen, loadGatewayConfig, stopPolling]);

  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  const resetAndClose = useCallback(() => {
    stopPolling();
    settledTxnRef.current = null;
    setStep('amount');
    setError(null);
    setStatusMessage('');
    setFailureCode(null);
    setActiveTxnid(null);
    setActiveIntentUrl(null);
    setActiveGenericIntentUrl(null);
    setCheckingStatus(false);
    onClose();
  }, [onClose, stopPolling]);

  const finalizeNonSuccess = useCallback(
    async (params: {
      nextStep: 'pending' | 'cancelled' | 'failed';
      txnid: string;
      referenceId: string;
      amount: number;
      mihpayid?: string;
      failureCode?: string;
      message: string;
    }) => {
      if (params.nextStep !== 'pending' && settledTxnRef.current === params.txnid) {
        return;
      }
      if (params.nextStep !== 'pending') {
        stopPolling();
        settledTxnRef.current = params.txnid;
      }

      setFailureCode(params.failureCode || null);
      setStatusMessage(params.message);
      setStep(params.nextStep);

      await onPaymentOutcome({
        status: params.nextStep === 'pending' ? 'Pending' : 'Failed',
        amount: params.amount,
        paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
        referenceId: params.referenceId,
        gatewayOrderId: params.txnid,
        gatewayPaymentId: params.mihpayid,
        failureCode: params.failureCode,
        cancelled: params.nextStep === 'cancelled',
        reason: params.message,
      });
    },
    [onPaymentOutcome, selectedUpiMeta.name, stopPolling]
  );

  const finalizeCompleted = useCallback(
    async (params: {
      txnid: string;
      referenceId: string;
      amount: number;
      mihpayid?: string;
    }) => {
      if (settledTxnRef.current === params.txnid) return;
      stopPolling();
      settledTxnRef.current = params.txnid;

      const creditedOk = await onPaymentOutcome({
        status: 'Completed',
        amount: params.amount,
        paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
        referenceId: params.referenceId,
        gatewayOrderId: params.txnid,
        gatewayPaymentId: params.mihpayid,
      });

      if (creditedOk === false) {
        setFailureCode('BACKEND_VERIFICATION_FAILED');
        setStep('failed');
        setStatusMessage(
          'Backend verification could not confirm this deposit. Your wallet balance was not updated.'
        );
        return;
      }

      resetAndClose();
    },
    [onPaymentOutcome, resetAndClose, selectedUpiMeta.name, stopPolling]
  );

  const handleCheckStatusNow = useCallback(
    async (txnidOverride?: string, silent = false) => {
      const targetTxn = txnidOverride || activeTxnid;
      if (!targetTxn || (checkingStatus && !silent)) return;
      if (!silent) setCheckingStatus(true);
      try {
        const result = await checkPayUTransactionStatus(targetTxn);
        if (settledTxnRef.current === targetTxn) return;

        if (result.status === 'Completed') {
          await finalizeCompleted({
            txnid: result.txnid,
            referenceId: result.referenceId || generateReferenceId('TOP'),
            amount: result.amount ?? parsedAmount,
            mihpayid: result.mihpayid,
          });
          return;
        }

        if (result.status === 'Cancelled') {
          await finalizeNonSuccess({
            nextStep: 'cancelled',
            txnid: result.txnid,
            referenceId: result.referenceId || generateReferenceId('CNC'),
            amount: result.amount ?? parsedAmount,
            mihpayid: result.mihpayid,
            failureCode: result.failureCode || 'USER_CANCELLED',
            message:
              result.message ||
              'Payment was cancelled before confirmation. Your wallet balance was not updated.',
          });
          return;
        }

        if (result.status === 'Failed') {
          const msg = formatPayUErrorMessage(
            {
              txnid: result.txnid,
              error_Message: result.message,
            },
            result.message
          );
          await finalizeNonSuccess({
            nextStep: 'failed',
            txnid: result.txnid,
            referenceId: result.referenceId || generateReferenceId('FLD'),
            amount: result.amount ?? parsedAmount,
            mihpayid: result.mihpayid,
            failureCode:
              result.failureCode ||
              (isInsufficientFundsMessage(msg) ? 'INSUFFICIENT_FUNDS' : 'BANK_DECLINED'),
            message: msg,
          });
          return;
        }

        if (!silent) {
          setStatusMessage(
            result.message ||
              `Still waiting for bank confirmation from ${selectedUpiMeta.name}. Check again in a moment.`
          );
        }
      } catch (err) {
        if (!silent) {
          setStatusMessage(
            err instanceof Error
              ? err.message
              : 'Could not check PayU transaction status right now.'
          );
        }
      } finally {
        if (!silent) setCheckingStatus(false);
      }
    },
    [
      activeTxnid,
      checkingStatus,
      finalizeCompleted,
      finalizeNonSuccess,
      parsedAmount,
      selectedUpiMeta.name,
    ]
  );

  const startStatusPolling = useCallback(
    (txnid: string) => {
      stopPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (settledTxnRef.current === txnid) {
          stopPolling();
          return;
        }
        void handleCheckStatusNow(txnid, true);
      }, STATUS_POLL_INTERVAL_MS);
    },
    [handleCheckStatusNow, stopPolling]
  );

  const handleContinueToUpi = () => {
    if (
      !amountInput.trim() ||
      Number.isNaN(rawParsed) ||
      parsedAmount < MIN_DEPOSIT_AMOUNT ||
      parsedAmount > MAX_DEPOSIT_AMOUNT
    ) {
      setError(
        `Enter a valid deposit amount between ${formatMoney(MIN_DEPOSIT_AMOUNT, currency, { decimals: 0 })} and ${formatMoney(MAX_DEPOSIT_AMOUNT, currency, { decimals: 0 })}.`
      );
      return;
    }
    setError(null);
    setStep('upi');
  };

  const handleCancelActiveDeposit = async () => {
    const txnid = activeTxnid;
    stopPolling();
    if (!txnid) {
      setStep('upi');
      return;
    }
    await finalizeNonSuccess({
      nextStep: 'cancelled',
      txnid,
      referenceId: generateReferenceId('CNC'),
      amount: parsedAmount,
      failureCode: 'USER_CANCELLED',
      message: 'Deposit cancelled by you. Your wallet balance was not updated.',
    });
  };

  const handleLivePayUCheckout = async () => {
    const cleanAmount = parsedAmount;
    if (
      !Number.isFinite(cleanAmount) ||
      cleanAmount < MIN_DEPOSIT_AMOUNT ||
      cleanAmount > MAX_DEPOSIT_AMOUNT
    ) {
      setError(
        `Enter a deposit amount between ${formatMoney(MIN_DEPOSIT_AMOUNT, currency, { decimals: 0 })} and ${formatMoney(MAX_DEPOSIT_AMOUNT, currency, { decimals: 0 })}.`
      );
      return;
    }

    const trimmedVpa = customVpa.trim();
    if (
      selectedUpi === 'other_upi' &&
      trimmedVpa &&
      !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(trimmedVpa)
    ) {
      setError('Enter a valid UPI ID (for example: name@okhdfcbank) or leave it blank.');
      return;
    }

    settledTxnRef.current = null;
    setError(null);
    setFailureCode(null);
    setStep('processing');
    setStatusMessage(`Creating verified order & opening ${selectedUpiMeta.name} UPI intent…`);

    try {
      const order = await createPayUOrder({
        amount: cleanAmount,
        currency: currency.code,
        upiApp: selectedUpi,
        phone: userProfile.phone,
        ...(trimmedVpa ? { vpa: trimmedVpa } : {}),
      });

      setActiveTxnid(order.txnid);

      const preferredIntent =
        order.upiIntent?.appSchemeUrl && isSafeUpiIntentUrl(order.upiIntent.appSchemeUrl)
          ? order.upiIntent.appSchemeUrl
          : order.upiIntent?.schemeUrl && isSafeUpiIntentUrl(order.upiIntent.schemeUrl)
            ? order.upiIntent.schemeUrl
            : null;
      const genericIntent =
        order.upiIntent?.schemeUrl && isSafeUpiIntentUrl(order.upiIntent.schemeUrl)
          ? order.upiIntent.schemeUrl
          : null;

      setActiveIntentUrl(preferredIntent);
      setActiveGenericIntentUrl(genericIntent);

      // Trigger the selected UPI app intent immediately if available
      if (preferredIntent) {
        triggerUpiAppIntent(preferredIntent);
      }

      // Start live server-to-server bank confirmation polling
      startStatusPolling(order.txnid);

      const sdkLoaded = await loadPayUBoltScript(order.environment);
      if (!sdkLoaded || !window.bolt) {
        setStatusMessage(
          preferredIntent
            ? `Complete the ${formatMoney(cleanAmount, currency)} payment in ${selectedUpiMeta.name}, then wait for bank confirmation.`
            : 'Could not load PayU checkout window. Waiting for bank confirmation or retry below.'
        );
        return;
      }

      window.bolt.launch(
        {
          key: order.key,
          txnid: order.txnid,
          hash: order.hash,
          amount: order.amount,
          firstname: order.firstname,
          email: order.email,
          phone: order.phone,
          productinfo: order.productinfo,
          surl: order.surl,
          furl: order.furl,
          udf1: order.udf1,
          udf2: order.udf2,
          udf3: order.udf3,
          udf4: order.udf4,
          udf5: order.udf5,
          enforce_paymethod: order.enforce_paymethod,
          pg: order.pg,
          bankcode: order.bankcode,
          ...(order.vpa ? { vpa: order.vpa } : {}),
        },
        {
          responseHandler: async (boltResult) => {
            if (settledTxnRef.current === order.txnid) return;
            const response = boltResult?.response;
            if (!response) {
              setStep('pending');
              setStatusMessage(
                'Payment window closed without a bank response. Tap Check Payment Status to verify.'
              );
              return;
            }

            const statusLower = (response.txnStatus || response.status || '').toLowerCase();
            if (statusLower === 'cancel' || statusLower === 'cancelled') {
              await finalizeNonSuccess({
                nextStep: 'cancelled',
                txnid: order.txnid,
                referenceId: order.receiptRef,
                amount: order.numericAmount,
                mihpayid: response.mihpayid,
                failureCode: 'USER_CANCELLED',
                message:
                  'Payment was cancelled before bank confirmation. Your wallet balance was not updated.',
              });
              return;
            }

            setStep('processing');
            setStatusMessage('Verifying bank response & PayU SHA-512 signature…');

            try {
              const verified = await verifyPayUPayment({
                ...response,
                key: response.key || order.key,
                txnid: response.txnid || order.txnid,
                amount: response.amount || order.amount,
                productinfo: response.productinfo || order.productinfo,
                firstname: response.firstname || order.firstname,
                email: response.email || order.email,
                udf1: response.udf1 ?? order.udf1,
                udf2: response.udf2 ?? order.udf2,
                udf3: response.udf3 ?? order.udf3,
                udf4: response.udf4 ?? order.udf4,
                udf5: response.udf5 ?? order.udf5,
                status: response.status || statusLower,
              });

              if (verified.verified && verified.status === 'Completed') {
                await finalizeCompleted({
                  txnid: verified.txnid,
                  referenceId: verified.referenceId,
                  amount: verified.amount,
                  mihpayid: verified.mihpayid,
                });
                return;
              }

              if (verified.status === 'Cancelled') {
                await finalizeNonSuccess({
                  nextStep: 'cancelled',
                  txnid: verified.txnid,
                  referenceId: verified.referenceId,
                  amount: order.numericAmount,
                  mihpayid: verified.mihpayid,
                  failureCode: verified.failureCode || 'USER_CANCELLED',
                  message:
                    verified.message ||
                    'Payment was cancelled before bank confirmation. Your wallet balance was not updated.',
                });
                return;
              }

              if (verified.status === 'Pending') {
                await finalizeNonSuccess({
                  nextStep: 'pending',
                  txnid: verified.txnid,
                  referenceId: verified.referenceId,
                  amount: order.numericAmount,
                  mihpayid: verified.mihpayid,
                  message:
                    verified.message ||
                    'Awaiting confirmation from your bank & UPI app. Your wallet balance was not changed.',
                });
                return;
              }

              const failMsg = formatPayUErrorMessage(response, verified.message);
              const code =
                verified.failureCode ||
                (isInsufficientFundsMessage(failMsg) ? 'INSUFFICIENT_FUNDS' : 'BANK_DECLINED');
              await finalizeNonSuccess({
                nextStep: 'failed',
                txnid: verified.txnid,
                referenceId: verified.referenceId,
                amount: order.numericAmount,
                mihpayid: verified.mihpayid,
                failureCode: code,
                message: failMsg,
              });
            } catch (verifyErr) {
              const reason =
                verifyErr instanceof Error
                  ? formatPayUErrorMessage(response, verifyErr.message)
                  : 'PayU verification failed. Your wallet balance was not updated.';
              await finalizeNonSuccess({
                nextStep: 'failed',
                txnid: order.txnid,
                referenceId: order.receiptRef,
                amount: order.numericAmount,
                mihpayid: response.mihpayid,
                failureCode: isInsufficientFundsMessage(reason)
                  ? 'INSUFFICIENT_FUNDS'
                  : 'VERIFICATION_FAILED',
                message: reason,
              });
            }
          },
          catchException: (boltErr) => {
            if (settledTxnRef.current === order.txnid) return;
            const msg = formatPayUErrorMessage(boltErr?.response, boltErr?.message);
            const isCancel = msg.toLowerCase().includes('cancel');
            const isInsufficient = isInsufficientFundsMessage(msg);
            void finalizeNonSuccess({
              nextStep: isCancel ? 'cancelled' : 'failed',
              txnid: order.txnid,
              referenceId: order.receiptRef,
              amount: order.numericAmount,
              failureCode: isInsufficient
                ? 'INSUFFICIENT_FUNDS'
                : isCancel
                  ? 'USER_CANCELLED'
                  : 'BANK_DECLINED',
              message: msg,
            });
          },
        }
      );
    } catch (err) {
      stopPolling();
      const reason =
        err instanceof Error ? err.message : 'Unable to initialize UPI deposit gateway.';
      setFailureCode(isInsufficientFundsMessage(reason) ? 'INSUFFICIENT_FUNDS' : 'GATEWAY_ERROR');
      setStep('failed');
      setStatusMessage(reason);
    }
  };

  const renderFooter = () => {
    if (step === 'amount') {
      return (
        <button
          type="button"
          onClick={handleContinueToUpi}
          className="w-full min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/25 transition-all cursor-pointer"
        >
          <span>
            Proceed with{' '}
            {parsedAmount > 0
              ? formatMoney(parsedAmount, currency, {
                  decimals: parsedAmount % 1 === 0 ? 0 : 2,
                })
              : formatMoney(0, currency, { decimals: 0 })}
          </span>
          <ChevronRight className="w-4 h-4" />
        </button>
      );
    }

    if (step === 'upi') {
      const configured = Boolean(gatewayConfig?.payuConfigured);
      return (
        <button
          type="button"
          disabled={loadingConfig || !configured}
          onClick={() => void handleLivePayUCheckout()}
          className="w-full min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>
            {loadingConfig
              ? 'Checking Gateway…'
              : configured
                ? `Pay ${formatMoney(parsedAmount, currency, {
                    decimals: parsedAmount % 1 === 0 ? 0 : 2,
                  })} via ${selectedUpiMeta.name}`
                : 'Configure PayU Gateway Keys in Secrets'}
          </span>
        </button>
      );
    }

    if (step === 'processing') {
      return (
        <div className="flex items-center gap-2.5">
          {activeTxnid && (
            <button
              type="button"
              disabled={checkingStatus}
              onClick={() => void handleCheckStatusNow()}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${checkingStatus ? 'animate-spin' : ''}`} />
              <span>{checkingStatus ? 'Verifying…' : 'Check Bank Status'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCancelActiveDeposit()}
            className="min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      );
    }

    if (step === 'pending') {
      return (
        <div className="space-y-2">
          {activeTxnid && (
            <button
              type="button"
              onClick={() => void handleCheckStatusNow()}
              disabled={checkingStatus}
              className="w-full min-h-[46px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${checkingStatus ? 'animate-spin' : ''}`} />
              <span>{checkingStatus ? 'Checking Bank Status…' : 'Check Payment Status'}</span>
            </button>
          )}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setStep('upi')}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-sm font-semibold transition-all cursor-pointer"
            >
              Retry Deposit
            </button>
            <button
              type="button"
              onClick={resetAndClose}
              className="min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      );
    }

    if (step === 'cancelled' || step === 'failed') {
      return (
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setFailureCode(null);
              setStep('upi');
            }}
            className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-sm font-semibold transition-all cursor-pointer"
          >
            Try Another Method
          </button>
          <button
            type="button"
            onClick={resetAndClose}
            className="min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      );
    }

    return null;
  };

  const isInsufficientError =
    failureCode === 'INSUFFICIENT_FUNDS' ||
    isInsufficientFundsMessage(statusMessage) ||
    statusMessage === INSUFFICIENT_BANK_FUNDS_MESSAGE;

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={resetAndClose}
      title={
        step === 'amount'
          ? 'Add Money'
          : step === 'upi'
            ? 'Choose UPI App'
            : step === 'processing'
              ? 'Waiting for Bank'
              : step === 'pending'
                ? 'Payment Pending'
                : step === 'cancelled'
                  ? 'Deposit Cancelled'
                  : isInsufficientError
                    ? 'Insufficient Bank Funds'
                    : 'Deposit Failed'
      }
      subtitle={
        step === 'upi'
          ? `Adding ${formatMoney(parsedAmount, currency, {
              decimals: parsedAmount % 1 === 0 ? 0 : 2,
            })} via verified UPI gateway`
          : `Verified UPI bank deposit · ${userProfile.handle}`
      }
      footer={renderFooter()}
    >
      {/* Step 1: Enter Deposit Amount + Quick Presets */}
      {step === 'amount' && (
        <div className="space-y-4">
          <div className="y2p-card rounded-3xl p-5">
            <div className="flex items-center justify-between text-xs y2p-muted mb-3">
              <span>Current Wallet Balance</span>
              <span className="font-bold y2p-text tabular-nums">
                {formatMoney(balance, currency)}
              </span>
            </div>

            <label
              htmlFor="add-money-amount-input"
              className="block text-xs font-semibold y2p-text-secondary mb-2"
            >
              Enter Deposit Amount
            </label>
            <div className="flex items-center gap-2 px-4 min-h-[60px] rounded-2xl y2p-input transition-colors">
              <span className="text-2xl font-bold y2p-muted">{currency.symbol}</span>
              <input
                id="add-money-amount-input"
                type="number"
                inputMode="decimal"
                min={MIN_DEPOSIT_AMOUNT}
                max={MAX_DEPOSIT_AMOUNT}
                step="any"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError(null);
                }}
                placeholder="1000"
                className="flex-1 bg-transparent outline-none text-3xl font-extrabold y2p-text placeholder:text-slate-300 dark:placeholder:text-slate-600 tabular-nums w-full"
              />
            </div>

            <div
              role="radiogroup"
              aria-label="Quick top-up amounts"
              className="mt-3 grid grid-cols-3 gap-2"
            >
              {PRESETS.map((preset) => {
                const active = parsedAmount === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setAmountInput(String(preset));
                      setError(null);
                    }}
                    className={`min-h-[44px] px-2 rounded-2xl text-xs font-bold tabular-nums border transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white border-[#0B1120] dark:border-[#4F46E5] shadow-md shadow-slate-900/15 dark:shadow-indigo-600/25'
                        : 'y2p-soft y2p-text hover:opacity-85'
                    }`}
                  >
                    {currency.symbol}
                    {preset.toLocaleString(currency.locale)}
                  </button>
                );
              })}
            </div>

            {error && (
              <p className="mt-2.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}
          </div>

          <div className="rounded-2xl bg-indigo-50/70 dark:bg-indigo-500/12 special:bg-white/55 border border-indigo-100 dark:border-indigo-400/20 special:border-white/75 p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-white dark:bg-indigo-500/25 special:bg-white/80 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="text-xs leading-relaxed y2p-text-secondary">
              <p className="font-semibold y2p-text">Bank-Verified UPI Deposit</p>
              <p className="mt-0.5">
                Funds are credited only after your UPI app and bank confirm settlement and our
                server validates the gateway signature.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: UPI Payment Options */}
      {step === 'upi' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setStep('amount')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 min-h-[32px] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Change amount
          </button>

          <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
            {UPI_OPTIONS.map((option) => {
              const selected = selectedUpi === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setSelectedUpi(option.id);
                    setError(null);
                  }}
                  className={`w-full min-h-[68px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-indigo-50/60 dark:bg-indigo-500/15 special:bg-indigo-500/12'
                      : 'hover:bg-slate-50/70 dark:hover:bg-white/5 special:hover:bg-white/40'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-2xl border font-extrabold text-sm flex items-center justify-center shrink-0 ${option.badgeClass}`}
                    >
                      {option.badgeText}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold y2p-text truncate">{option.name}</p>
                      <p className="text-xs y2p-muted truncate">{option.subtitle}</p>
                    </div>
                  </div>
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 transition-colors ${
                      selected
                        ? 'bg-[#4F46E5] border-[#4F46E5] text-white'
                        : 'border-slate-300 dark:border-white/25 text-transparent'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
          </div>

          {selectedUpi === 'other_upi' && (
            <div className="y2p-card rounded-2xl p-3.5 space-y-1.5">
              <label
                htmlFor="payu-upi-vpa"
                className="block text-[11px] font-semibold y2p-text-secondary"
              >
                Optional UPI ID (for collect request)
              </label>
              <input
                id="payu-upi-vpa"
                type="text"
                value={customVpa}
                onChange={(e) => {
                  setCustomVpa(e.target.value);
                  setError(null);
                }}
                placeholder="name@okhdfcbank"
                className="w-full min-h-[42px] px-3 rounded-xl y2p-soft border text-sm y2p-text placeholder:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
          )}

          {!loadingConfig && !gatewayConfig?.payuConfigured && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/15 special:bg-amber-50/75 border border-amber-200 dark:border-amber-400/30 p-4 space-y-2.5">
              <div className="flex items-start gap-3">
                <Info className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                  <p className="font-bold">Live UPI Gateway Credentials Required</p>
                  <p className="mt-0.5">
                    Add <code className="font-semibold">PAYU_MERCHANT_KEY</code>,{' '}
                    <code className="font-semibold">PAYU_MERCHANT_SALT</code>, and{' '}
                    <code className="font-semibold">PAYU_ENV</code> (<code>test</code> or{' '}
                    <code>production</code>) in Secrets to process real UPI deposits. Dummy balance
                    credits are disabled so your wallet stays strictly tied to bank settlement.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={loadGatewayConfig}
                className="min-h-[36px] px-3 rounded-xl bg-amber-900/10 hover:bg-amber-900/15 dark:bg-white/10 dark:hover:bg-white/15 text-[11px] font-semibold text-amber-900 dark:text-amber-100 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Recheck Gateway Status
              </button>
            </div>
          )}

          {gatewayConfig?.payuConfigured && (
            <div className="flex items-center justify-center gap-1.5 text-[11px] font-medium y2p-muted">
              <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" />
              <span>
                Secured by PayU UPI ({gatewayConfig.environment === 'production' ? 'Live' : 'Test'}) · SHA-512 &amp; S2S verified
              </span>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Processing & Awaiting Bank Confirmation */}
      {step === 'processing' && (
        <div className="y2p-card rounded-3xl p-8 text-center">
          <div className="mx-auto w-14 h-14 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">Waiting for bank confirmation</p>
          <p className="mt-1.5 text-xs y2p-muted leading-relaxed">{statusMessage}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            {activeIntentUrl && isSafeUpiIntentUrl(activeIntentUrl) && (
              <a
                href={activeIntentUrl}
                rel="noopener noreferrer"
                className="min-h-[38px] px-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-500/20 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 inline-flex items-center gap-1.5 hover:opacity-85"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open {selectedUpiMeta.name}
              </a>
            )}
            {activeGenericIntentUrl &&
              activeGenericIntentUrl !== activeIntentUrl &&
              isSafeUpiIntentUrl(activeGenericIntentUrl) && (
                <a
                  href={activeGenericIntentUrl}
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3.5 rounded-xl y2p-soft border text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Any UPI App
                </a>
              )}
          </div>
        </div>
      )}

      {/* Step 4: Pending */}
      {step === 'pending' && (
        <div className="y2p-card rounded-3xl p-7 border-amber-200! dark:border-amber-400/30! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-amber-50 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300 flex items-center justify-center">
            <Clock className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">Payment Pending</p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">{statusMessage}</p>
          <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
            Your wallet balance was not updated. Funds are credited only after bank confirmation.
          </p>
        </div>
      )}

      {/* Step 5: Cancelled */}
      {step === 'cancelled' && (
        <div className="y2p-card rounded-3xl p-7 border-slate-200! dark:border-white/15! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center">
            <Ban className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">Deposit Cancelled</p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">{statusMessage}</p>
          <p className="mt-3 text-[11px] y2p-muted font-medium">
            No amount was deducted or added to your U2Pay wallet.
          </p>
        </div>
      )}

      {/* Step 6: Failed (including clear Insufficient Bank Funds alert) */}
      {step === 'failed' && (
        <div className="y2p-card rounded-3xl p-7 border-rose-200! dark:border-rose-400/30! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 flex items-center justify-center">
            <AlertCircle className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">
            {isInsufficientError ? 'Insufficient Bank Funds' : 'Payment Failed'}
          </p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">{statusMessage}</p>
          <p className="mt-3 text-[11px] text-rose-600 dark:text-rose-300 font-medium">
            No amount was credited to your wallet.
          </p>
        </div>
      )}
    </SheetContainer>
  );
}
