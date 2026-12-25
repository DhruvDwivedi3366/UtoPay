import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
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
  isSafeUpiIntentUrl,
  loadPayUBoltScript,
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
  reason?: string;
}

interface AddMoneySheetProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  userProfile: UserProfile;
  onPaymentOutcome: (payload: TopUpOutcomePayload) => Promise<void>;
}

const PRESETS = [500, 1000, 1500, 2000, 2500, 3000] as const;
const ALLOWED_PRESET_SET = new Set<number>(PRESETS);

const UPI_OPTIONS: Array<{
  id: UpiAppId;
  name: string;
  subtitle: string;
  badgeText: string;
  badgeClass: string;
}> = [
  {
    id: 'gpay',
    name: 'Google Pay',
    subtitle: 'UPI Intent via PayU (TEZ)',
    badgeText: 'G',
    badgeClass:
      'bg-blue-50 text-blue-600 border-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-400/25 special:bg-blue-500/15 special:text-blue-700 special:border-white/70',
  },
  {
    id: 'phonepe',
    name: 'PhonePe',
    subtitle: 'Pay securely via PayU UPI',
    badgeText: 'Pe',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-100 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-400/25 special:bg-purple-500/15 special:text-purple-700 special:border-white/70',
  },
  {
    id: 'paytm',
    name: 'Paytm',
    subtitle: 'Pay via Paytm UPI',
    badgeText: 'Pt',
    badgeClass:
      'bg-sky-50 text-sky-600 border-sky-100 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-400/25 special:bg-sky-500/15 special:text-sky-700 special:border-white/70',
  },
  {
    id: 'other_upi',
    name: 'Other UPI App',
    subtitle: 'BHIM, Amazon Pay, or UPI ID',
    badgeText: 'UPI',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-400/25 special:bg-emerald-500/15 special:text-emerald-700 special:border-white/70',
  },
];

type SheetStep = 'amount' | 'upi' | 'processing' | 'pending' | 'failed';

export function AddMoneySheet({
  isOpen,
  onClose,
  balance,
  currency,
  userProfile,
  onPaymentOutcome,
}: AddMoneySheetProps) {
  const [step, setStep] = useState<SheetStep>('amount');
  const [selectedAmount, setSelectedAmount] = useState<number>(1000);
  const [selectedUpi, setSelectedUpi] = useState<UpiAppId>('gpay');
  const [customVpa, setCustomVpa] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [gatewayConfig, setGatewayConfig] = useState<PaymentGatewayConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [activeTxnid, setActiveTxnid] = useState<string | null>(null);
  const [activeIntentUrl, setActiveIntentUrl] = useState<string | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const parsedAmount = selectedAmount;
  const selectedUpiMeta =
    UPI_OPTIONS.find((item) => item.id === selectedUpi) ?? UPI_OPTIONS[0];

  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

  const resetAndClose = () => {
    setStep('amount');
    setError(null);
    setStatusMessage('');
    setActiveTxnid(null);
    setActiveIntentUrl(null);
    setCheckingStatus(false);
    onClose();
  };

  const handleContinueToUpi = () => {
    if (!ALLOWED_PRESET_SET.has(selectedAmount)) {
      setError('Select one of the available preset top-up amounts.');
      return;
    }
    setError(null);
    setStep('upi');
  };

  const handleCheckPendingStatus = async () => {
    if (!activeTxnid || checkingStatus) return;
    setCheckingStatus(true);
    try {
      const result = await checkPayUTransactionStatus(activeTxnid);
      if (result.status === 'Completed') {
        await onPaymentOutcome({
          status: 'Completed',
          amount: parsedAmount,
          paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
          referenceId: result.referenceId || generateReferenceId('TOP'),
          gatewayOrderId: result.txnid,
          gatewayPaymentId: result.mihpayid,
        });
        resetAndClose();
        return;
      }
      if (result.status === 'Failed') {
        const msg =
          result.message || 'PayU confirmed that the transaction did not complete.';
        setStep('failed');
        setStatusMessage(msg);
        await onPaymentOutcome({
          status: 'Failed',
          amount: parsedAmount,
          paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
          referenceId: result.referenceId || generateReferenceId('FLD'),
          gatewayOrderId: result.txnid,
          gatewayPaymentId: result.mihpayid,
          reason: msg,
        });
        return;
      }
      setStatusMessage(
        result.message ||
          'Still awaiting confirmation from PayU & your UPI app. Try again in a moment.'
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error
          ? err.message
          : 'Could not check PayU transaction status right now.'
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleLivePayUCheckout = async () => {
    const cleanAmount = selectedAmount;
    if (!ALLOWED_PRESET_SET.has(cleanAmount)) {
      setError('Select one of the available preset top-up amounts.');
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

    setError(null);
    setStep('processing');
    setStatusMessage(`Initializing PayU checkout for ${selectedUpiMeta.name}…`);

    try {
      const order = await createPayUOrder({
        amount: cleanAmount,
        currency: currency.code,
        upiApp: selectedUpi,
        ...(trimmedVpa ? { vpa: trimmedVpa } : {}),
      });

      setActiveTxnid(order.txnid);
      if (order.upiIntent?.schemeUrl && isSafeUpiIntentUrl(order.upiIntent.schemeUrl)) {
        setActiveIntentUrl(order.upiIntent.schemeUrl);
      } else {
        setActiveIntentUrl(null);
      }

      const sdkLoaded = await loadPayUBoltScript(order.environment);
      if (!sdkLoaded || !window.bolt) {
        setStep('failed');
        setStatusMessage(
          'Could not load PayU Bolt Checkout SDK. Check your internet connection and retry.'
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
            const response = boltResult?.response;
            if (!response) {
              setStep('pending');
              setStatusMessage(
                'PayU checkout closed without a response. Use Check Status if money was debited.'
              );
              return;
            }

            const statusLower = (response.txnStatus || response.status || '').toLowerCase();
            if (statusLower === 'cancel') {
              const cancelMsg = 'Payment was cancelled before confirmation.';
              setStep('pending');
              setStatusMessage(cancelMsg);
              await onPaymentOutcome({
                status: 'Pending',
                amount: cleanAmount,
                paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
                referenceId: order.receiptRef,
                gatewayOrderId: order.txnid,
                gatewayPaymentId: response.mihpayid,
                reason: cancelMsg,
              });
              return;
            }

            setStep('processing');
            setStatusMessage('Verifying PayU SHA-512 signature & settlement status…');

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
                await onPaymentOutcome({
                  status: 'Completed',
                  amount: cleanAmount,
                  paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
                  referenceId: verified.referenceId,
                  gatewayOrderId: verified.txnid,
                  gatewayPaymentId: verified.mihpayid,
                });
                resetAndClose();
                return;
              }

              if (verified.status === 'Pending') {
                const pendingMsg =
                  verified.message ||
                  'Payment is awaiting confirmation from PayU & your UPI app.';
                setStep('pending');
                setStatusMessage(pendingMsg);
                await onPaymentOutcome({
                  status: 'Pending',
                  amount: cleanAmount,
                  paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
                  referenceId: verified.referenceId,
                  gatewayOrderId: verified.txnid,
                  gatewayPaymentId: verified.mihpayid,
                  reason: pendingMsg,
                });
                return;
              }

              const failMsg = formatPayUErrorMessage(response, verified.message);
              setStep('failed');
              setStatusMessage(failMsg);
              await onPaymentOutcome({
                status: 'Failed',
                amount: cleanAmount,
                paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
                referenceId: verified.referenceId,
                gatewayOrderId: verified.txnid,
                gatewayPaymentId: verified.mihpayid,
                reason: failMsg,
              });
            } catch (verifyErr) {
              const reason =
                verifyErr instanceof Error
                  ? verifyErr.message
                  : 'PayU signature verification failed.';
              setStep('failed');
              setStatusMessage(reason);
              await onPaymentOutcome({
                status: 'Failed',
                amount: cleanAmount,
                paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
                referenceId: order.receiptRef,
                gatewayOrderId: order.txnid,
                gatewayPaymentId: response.mihpayid,
                reason,
              });
            }
          },
          catchException: (boltErr) => {
            const msg = formatPayUErrorMessage(boltErr?.response, boltErr?.message);
            const isCancel = msg.toLowerCase().includes('cancel');
            setStep(isCancel ? 'pending' : 'failed');
            setStatusMessage(msg);
            void onPaymentOutcome({
              status: isCancel ? 'Pending' : 'Failed',
              amount: cleanAmount,
              paymentMethod: `${selectedUpiMeta.name} (PayU UPI)`,
              referenceId: order.receiptRef,
              gatewayOrderId: order.txnid,
              reason: msg,
            });
          },
        }
      );
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : 'Unable to start PayU checkout.';
      setStep('failed');
      setStatusMessage(reason);
    }
  };

  // Explicit sandbox preview actions when PAYU_MERCHANT_KEY/SALT are not yet configured
  const handleSandboxOutcome = async (outcome: 'Completed' | 'Pending' | 'Failed') => {
    const cleanAmount = selectedAmount;
    if (!ALLOWED_PRESET_SET.has(cleanAmount)) return;
    const txnid = `U2P_TEST_${Date.now().toString(36).toUpperCase()}`;
    setActiveTxnid(txnid);
    setStep('processing');
    setStatusMessage(`Testing ${outcome.toLowerCase()} state for PayU ${selectedUpiMeta.name}…`);

    await new Promise((resolve) => setTimeout(resolve, 700));

    if (outcome === 'Completed') {
      await onPaymentOutcome({
        status: 'Completed',
        amount: cleanAmount,
        paymentMethod: `${selectedUpiMeta.name} (PayU Sandbox)`,
        referenceId: generateReferenceId('TOP'),
        gatewayOrderId: txnid,
        gatewayPaymentId: `payu_mih_${Date.now().toString(36)}`,
      });
      resetAndClose();
      return;
    }

    if (outcome === 'Pending') {
      const msg = 'Payment is awaiting confirmation from PayU & your UPI app.';
      setStep('pending');
      setStatusMessage(msg);
      await onPaymentOutcome({
        status: 'Pending',
        amount: cleanAmount,
        paymentMethod: `${selectedUpiMeta.name} (PayU Sandbox)`,
        referenceId: generateReferenceId('PND'),
        gatewayOrderId: txnid,
        reason: msg,
      });
      return;
    }

    const failMsg = 'PayU UPI transaction declined (sandbox test failure).';
    setStep('failed');
    setStatusMessage(failMsg);
    await onPaymentOutcome({
      status: 'Failed',
      amount: cleanAmount,
      paymentMethod: `${selectedUpiMeta.name} (PayU Sandbox)`,
      referenceId: generateReferenceId('FLD'),
      gatewayOrderId: txnid,
      reason: failMsg,
    });
  };

  const renderFooter = () => {
    if (step === 'amount') {
      return (
        <button
          type="button"
          onClick={handleContinueToUpi}
          className="w-full min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/25 transition-all"
        >
          <span>
            Proceed with {formatMoney(selectedAmount, currency, { decimals: 0 })}
          </span>
          <ChevronRight className="w-4 h-4" />
        </button>
      );
    }

    if (step === 'upi') {
      if (gatewayConfig?.payuConfigured) {
        return (
          <button
            type="button"
            onClick={handleLivePayUCheckout}
            className="w-full min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>
              Pay {formatMoney(parsedAmount, currency, { decimals: 0 })} via{' '}
              {selectedUpiMeta.name}
            </span>
          </button>
        );
      }

      return (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => handleSandboxOutcome('Completed')}
            className="w-full min-h-[46px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 active:scale-[0.99] text-white text-sm font-semibold transition-all"
          >
            Test Success · Credit {formatMoney(parsedAmount, currency, { decimals: 0 })}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSandboxOutcome('Pending')}
              className="min-h-[40px] rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 dark:text-amber-200 special:bg-amber-100/75 text-xs font-semibold transition-colors"
            >
              Test Pending
            </button>
            <button
              type="button"
              onClick={() => handleSandboxOutcome('Failed')}
              className="min-h-[40px] rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:hover:bg-rose-500/25 dark:text-rose-200 special:bg-rose-100/75 text-xs font-semibold transition-colors"
            >
              Test Failure
            </button>
          </div>
        </div>
      );
    }

    if (step === 'pending') {
      return (
        <div className="space-y-2">
          {activeTxnid && gatewayConfig?.payuConfigured && (
            <button
              type="button"
              onClick={handleCheckPendingStatus}
              disabled={checkingStatus}
              className="w-full min-h-[46px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all"
            >
              <RefreshCw className={`w-4 h-4 ${checkingStatus ? 'animate-spin' : ''}`} />
              <span>{checkingStatus ? 'Checking PayU Status…' : 'Check Payment Status'}</span>
            </button>
          )}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setStep('upi')}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-sm font-semibold transition-all"
            >
              Retry Payment
            </button>
            <button
              type="button"
              onClick={resetAndClose}
              className="min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      );
    }

    if (step === 'failed') {
      return (
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setStep('upi')}
            className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-sm font-semibold transition-all"
          >
            Retry Payment
          </button>
          <button
            type="button"
            onClick={resetAndClose}
            className="min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors"
          >
            Close
          </button>
        </div>
      );
    }

    return null;
  };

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
              ? 'Processing Payment'
              : step === 'pending'
                ? 'Payment Pending'
                : 'Payment Failed'
      }
      subtitle={
        step === 'upi'
          ? `Adding ${formatMoney(parsedAmount, currency, {
              decimals: parsedAmount % 1 === 0 ? 0 : 2,
            })} via PayU UPI`
          : `Secure U2Pay Wallet top-up · ${userProfile.handle}`
      }
      footer={renderFooter()}
    >
      {/* Step 1: Select Fixed Preset Amount */}
      {step === 'amount' && (
        <div className="space-y-4">
          <div className="y2p-card rounded-3xl p-5">
            <div className="flex items-center justify-between text-xs y2p-muted mb-3">
              <span>Current Wallet Balance</span>
              <span className="font-bold y2p-text tabular-nums">
                {formatMoney(balance, currency)}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2 mb-3">
              <p className="text-xs font-semibold y2p-text-secondary">
                Select Top-Up Amount
              </p>
              <span className="text-2xl font-extrabold y2p-text tabular-nums">
                {formatMoney(selectedAmount, currency, { decimals: 0 })}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Top-up amount presets"
              className="grid grid-cols-3 gap-2.5"
            >
              {PRESETS.map((preset) => {
                const active = selectedAmount === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setSelectedAmount(preset);
                      setError(null);
                    }}
                    className={`min-h-[54px] px-2 rounded-2xl text-sm font-bold tabular-nums border transition-all active:scale-95 whitespace-nowrap ${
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
              <p className="font-semibold y2p-text">UPI Intents via PayU</p>
              <p className="mt-0.5">
                Next step lets you pay via Google Pay, PhonePe, Paytm, or any UPI ID with
                SHA-512 verified PayU Bolt checkout.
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
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 min-h-[32px]"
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
                  className={`w-full min-h-[68px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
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
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-500/15 special:bg-amber-50/75 border border-amber-200 dark:border-amber-400/30 p-4 flex items-start gap-3">
              <Info className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-100">
                <p className="font-bold">PayU keys not configured yet</p>
                <p className="mt-0.5">
                  Add <code className="font-semibold">PAYU_MERCHANT_KEY</code>,{' '}
                  <code className="font-semibold">PAYU_MERCHANT_SALT</code>, and{' '}
                  <code className="font-semibold">PAYU_ENV</code> (<code>test</code> or{' '}
                  <code>production</code>) in Secrets to launch live PayU Bolt UPI checkout. You
                  can test Success, Pending, and Failure outcomes below in sandbox mode.
                </p>
              </div>
            </div>
          )}

          {gatewayConfig?.payuConfigured && (
            <div className="flex items-center justify-center gap-1.5 text-[11px] font-medium y2p-muted">
              <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" />
              <span>
                Secured by PayU Bolt ({gatewayConfig.environment === 'production' ? 'Live' : 'Test'}) · SHA-512 verified
              </span>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Processing */}
      {step === 'processing' && (
        <div className="y2p-card rounded-3xl p-8 text-center">
          <div className="mx-auto w-14 h-14 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">Waiting for confirmation</p>
          <p className="mt-1.5 text-xs y2p-muted leading-relaxed">{statusMessage}</p>
          {activeIntentUrl && isSafeUpiIntentUrl(activeIntentUrl) && (
            <a
              href={activeIntentUrl}
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open UPI app directly
            </a>
          )}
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
            Your wallet balance was not changed. A pending receipt was saved to History.
          </p>
        </div>
      )}

      {/* Step 5: Failed */}
      {step === 'failed' && (
        <div className="y2p-card rounded-3xl p-7 border-rose-200! dark:border-rose-400/30! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 flex items-center justify-center">
            <AlertCircle className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">Payment Failed</p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">{statusMessage}</p>
          <p className="mt-3 text-[11px] text-rose-600 dark:text-rose-300 font-medium">
            No amount was credited to your wallet.
          </p>
        </div>
      )}
    </SheetContainer>
  );
}
