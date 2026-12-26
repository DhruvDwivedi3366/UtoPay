import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Globe,
  Loader2,
  RefreshCw,
  Smartphone,
  Wifi,
} from 'lucide-react';
import { RECHARGE_PLANS } from '../data/mockData';
import { lookupMnpNumber, MnpApiError } from '../lib/mnp';
import {
  CANONICAL_OPERATORS,
  INDIAN_TELECOM_CIRCLES,
  mnpResultToOperatorInfo,
  parsePhoneForMnp,
  type MnpLookupResult,
} from '../lib/mnpNormalizer';
import type {
  CurrencyConfig,
  OperatorInfo,
  RechargeCategory,
  RechargePlan,
} from '../types/wallet';
import { formatMoney, sanitizeMobile } from '../utils/format';
import { DigitProgressBar } from './DigitProgressBar';
import { SheetContainer } from './SheetContainer';

interface MobileRechargeModalProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  onConfirmRecharge: (payload: {
    mobile: string;
    operator: OperatorInfo;
    plan: RechargePlan;
    simulateTechnicalError?: boolean;
  }) => Promise<boolean>;
  onOpenAddMoney?: () => void;
}

const CATEGORIES: RechargeCategory[] = ['Popular', 'Data', 'Unlimited'];

export function MobileRechargeModal({
  isOpen,
  onClose,
  balance,
  currency,
  onConfirmRecharge,
  onOpenAddMoney,
}: MobileRechargeModalProps) {
  const [intlMode, setIntlMode] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [activeCategory, setActiveCategory] = useState<RechargeCategory>('Popular');
  const [simulateTechnicalError, setSimulateTechnicalError] = useState(false);

  // Real-time MNP resolution state
  const [mnpLoading, setMnpLoading] = useState(false);
  const [mnpResult, setMnpResult] = useState<MnpLookupResult | null>(null);
  const [mnpError, setMnpError] = useState<{
    message: string;
    code?: string;
    requiredSecrets?: string[];
  } | null>(null);
  const [lookupNonce, setLookupNonce] = useState(0);
  const [forceRefreshNext, setForceRefreshNext] = useState(false);

  // Manual operator + circle fallback / override state
  const [manualOperatorIndex, setManualOperatorIndex] = useState<number | null>(null);
  const [manualCircle, setManualCircle] = useState<string>('');
  const [showOperatorPicker, setShowOperatorPicker] = useState(false);

  const [selectedPlan, setSelectedPlan] = useState<RechargePlan | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedPhone = useMemo(() => {
    if (!intlMode) {
      if (phoneInput.length !== 10) {
        return {
          valid: false,
          e164: '',
          nationalNumber: phoneInput,
          countryCode: 'IN',
          isIndianMobile: false,
        };
      }
      return parsePhoneForMnp(phoneInput);
    }
    const candidate = phoneInput.startsWith('+') ? phoneInput : `+${phoneInput}`;
    return parsePhoneForMnp(candidate);
  }, [intlMode, phoneInput]);

  const isPhoneComplete = parsedPhone.valid;

  const activeOperator: OperatorInfo | null = useMemo(() => {
    if (manualOperatorIndex !== null) {
      const spec = CANONICAL_OPERATORS[manualOperatorIndex];
      return {
        name: spec.name,
        shortCode: spec.shortCode,
        accentColor: spec.accentColor,
        circle:
          manualCircle ||
          mnpResult?.circle ||
          (intlMode ? 'International' : 'All India'),
      };
    }
    if (mnpResult) {
      return {
        ...mnpResultToOperatorInfo(mnpResult),
        circle: manualCircle || mnpResult.circle,
      };
    }
    return null;
  }, [intlMode, manualCircle, manualOperatorIndex, mnpResult]);

  const filteredPlans = useMemo(
    () => RECHARGE_PLANS.filter((p) => p.category === activeCategory),
    [activeCategory]
  );

  // Debounced live MNP lookup whenever a valid phone number is completed
  useEffect(() => {
    if (!isOpen || !parsedPhone.valid || !parsedPhone.e164) {
      setMnpLoading(false);
      setMnpResult(null);
      setMnpError(null);
      return;
    }

    const controller = new AbortController();
    let active = true;
    const shouldForce = forceRefreshNext;
    if (shouldForce) {
      setForceRefreshNext(false);
    }

    const delayMs = intlMode && !shouldForce ? 350 : 80;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setMnpLoading(true);
      setMnpError(null);

      lookupMnpNumber({
        phone: parsedPhone.e164,
        forceRefresh: shouldForce,
        signal: controller.signal,
      })
        .then((res) => {
          if (!active) return;
          setMnpResult(res);
          setMnpError(null);
          setManualOperatorIndex(null);
          setManualCircle('');
          setShowOperatorPicker(false);
        })
        .catch((err: unknown) => {
          if (!active || controller.signal.aborted) return;
          setMnpResult(null);
          if (err instanceof MnpApiError) {
            setMnpError({
              message: err.message,
              code: err.code,
              requiredSecrets: err.requiredSecrets,
            });
          } else {
            setMnpError({
              message:
                err instanceof Error
                  ? err.message
                  : 'Unable to fetch live MNP data right now.',
            });
          }
        })
        .finally(() => {
          if (active) setMnpLoading(false);
        });
    }, delayMs);

    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    forceRefreshNext,
    intlMode,
    isOpen,
    lookupNonce,
    parsedPhone.e164,
    parsedPhone.valid,
  ]);

  const handleClose = () => {
    setIntlMode(false);
    setPhoneInput('');
    setActiveCategory('Popular');
    setMnpLoading(false);
    setMnpResult(null);
    setMnpError(null);
    setManualOperatorIndex(null);
    setManualCircle('');
    setShowOperatorPicker(false);
    setSelectedPlan(null);
    setSubmitting(false);
    setError(null);
    onClose();
  };

  const handleInputChange = (raw: string) => {
    if (intlMode) {
      const cleaned = raw.replace(/[^\d+]/g, '').slice(0, 16);
      setPhoneInput(cleaned);
    } else {
      const cleaned = sanitizeMobile(raw);
      setPhoneInput(cleaned);
    }
    setError(null);
    setMnpResult(null);
    setMnpError(null);
    setManualOperatorIndex(null);
    setManualCircle('');
    setSelectedPlan(null);
    setShowOperatorPicker(false);
  };

  const handleToggleIntlMode = useCallback(() => {
    setIntlMode((prev) => !prev);
    setPhoneInput('');
    setMnpResult(null);
    setMnpError(null);
    setManualOperatorIndex(null);
    setManualCircle('');
    setSelectedPlan(null);
    setShowOperatorPicker(false);
    setError(null);
  }, []);

  const handleRefreshMnp = () => {
    if (!parsedPhone.valid || mnpLoading) return;
    setForceRefreshNext(true);
    setLookupNonce((n) => n + 1);
  };

  const handlePay = async () => {
    if (submitting) return;
    if (!isPhoneComplete) {
      setError(
        intlMode
          ? 'Enter a valid international phone number with country code.'
          : 'Enter a valid 10-digit Indian mobile number to continue.'
      );
      return;
    }
    if (!activeOperator) {
      setError('Select your mobile operator and telecom circle to continue.');
      return;
    }
    if (!selectedPlan) {
      setError('Select a recharge plan to pay from your wallet.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const ok = await onConfirmRecharge({
        mobile: parsedPhone.isIndianMobile
          ? parsedPhone.nationalNumber
          : parsedPhone.e164,
        operator: activeOperator,
        plan: selectedPlan,
        simulateTechnicalError,
      });
      if (ok || selectedPlan.price > balance) {
        handleClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const isManualOverride = manualOperatorIndex !== null || Boolean(manualCircle);

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={handleClose}
      title="Mobile Recharge"
      subtitle="Live MNP operator & circle detection"
      fullHeight
      footer={
        isPhoneComplete && activeOperator && selectedPlan ? (
          <div className="space-y-2.5">
            {selectedPlan.price > balance && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                <div className="flex items-center justify-between font-semibold">
                  <span>Insufficient Balance Warning</span>
                  <span>Available: {formatMoney(balance, currency)}</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  Proceeding will run balance verification and record this transaction with status <span className="font-bold">Failed</span> without balance deduction.
                </p>
                {onOpenAddMoney && (
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onOpenAddMoney();
                    }}
                    className="text-[11px] font-bold text-[#4F46E5] dark:text-indigo-300 underline cursor-pointer"
                  >
                    + Add Money to Wallet first
                  </button>
                )}
              </div>
            )}

            <label className="flex items-center gap-2 px-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={simulateTechnicalError}
                onChange={(e) => setSimulateTechnicalError(e.target.checked)}
                className="w-4 h-4 rounded text-[#4F46E5] focus:ring-indigo-500 cursor-pointer"
              />
              <span className="text-[11px] font-medium">
                Simulate gateway technical error (test 24h Pending re-evaluation)
              </span>
            </label>

            {error && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handlePay()}
              className={`w-full min-h-[48px] rounded-2xl disabled:opacity-60 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer ${
                selectedPlan.price > balance
                  ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/25'
                  : 'bg-[#4F46E5] hover:bg-indigo-500 shadow-indigo-600/25'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying balance & authorizing…</span>
                </>
              ) : selectedPlan.price > balance ? (
                <span>
                  Verify Balance & Pay {formatMoney(selectedPlan.price, currency, { decimals: 0 })} (Will Fail)
                </span>
              ) : (
                <span>
                  Pay {formatMoney(selectedPlan.price, currency, { decimals: 0 })} from Wallet
                </span>
              )}
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs y2p-muted">
            <span>Wallet Balance</span>
            <span className="font-bold y2p-text tabular-nums">
              {formatMoney(balance, currency)}
            </span>
          </div>
        )
      }
    >
      {/* Phone Number Input */}
      <div className="y2p-card rounded-3xl p-4">
        <div className="flex items-center justify-between gap-2 mb-2">
          <label
            htmlFor="recharge-mobile-input"
            className="text-xs font-semibold y2p-text-secondary"
          >
            {intlMode ? 'International Phone Number' : 'Prepaid Mobile Number'}
          </label>
          <button
            type="button"
            onClick={handleToggleIntlMode}
            className="min-h-[32px] px-2.5 rounded-xl y2p-soft border text-[11px] font-semibold y2p-text-secondary hover:opacity-85 inline-flex items-center gap-1.5 transition-colors"
          >
            <Globe className="w-3.5 h-3.5 text-[#4F46E5] dark:text-indigo-300" />
            {intlMode ? 'Switch to +91 India' : 'International +'}
          </button>
        </div>

        <div
          className={`flex items-center gap-2.5 px-3.5 min-h-[52px] rounded-2xl border transition-colors ${
            isPhoneComplete
              ? 'border-[#10B981] bg-emerald-50/40 dark:bg-emerald-500/10 special:bg-emerald-50/60'
              : 'y2p-input'
          }`}
        >
          <span className="text-sm font-semibold y2p-muted tabular-nums select-none">
            {intlMode ? 'E.164' : '+91'}
          </span>
          <span
            className="h-5 w-px bg-slate-200 dark:bg-white/15 special:bg-slate-400/30"
            aria-hidden="true"
          />
          <input
            id="recharge-mobile-input"
            type="tel"
            inputMode={intlMode ? 'tel' : 'numeric'}
            autoComplete={intlMode ? 'tel' : 'tel-national'}
            placeholder={intlMode ? '+14155552671' : '9876543210'}
            value={phoneInput}
            onChange={(e) => handleInputChange(e.target.value)}
            className="flex-1 bg-transparent outline-none text-lg font-bold tracking-[0.06em] y2p-text placeholder:text-slate-300 dark:placeholder:text-slate-600 placeholder:font-medium tabular-nums"
          />
          {phoneInput.length > 0 && (
            <button
              type="button"
              onClick={() => handleInputChange('')}
              className="text-xs font-semibold y2p-muted hover:text-indigo-500 px-2 py-1 min-h-[32px]"
            >
              Clear
            </button>
          )}
        </div>

        {!intlMode && <DigitProgressBar digitCount={phoneInput.length} maxDigits={10} />}

        {!isPhoneComplete && (
          <div className="mt-3 pt-3 border-t y2p-divider flex items-center justify-between gap-2">
            <span className="text-[11px] y2p-muted">
              {intlMode
                ? 'Include country code (e.g. +919820451920):'
                : 'Try a sample number:'}
            </span>
            <button
              type="button"
              onClick={() =>
                handleInputChange(intlMode ? '+919820451920' : '9820451920')
              }
              className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 tabular-nums min-h-[32px] px-2 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-500/15 special:hover:bg-white/60 transition-colors"
            >
              {intlMode ? '+919820451920' : '9820451920'}
            </button>
          </div>
        )}
      </div>

      {/* Operator & MNP Resolution Section */}
      {!isPhoneComplete ? (
        <div className="mt-5 px-2 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl y2p-soft border y2p-muted flex items-center justify-center">
            <Smartphone className="w-6 h-6" />
          </div>
          <p className="mt-3 text-sm font-semibold y2p-text">
            {intlMode
              ? 'Enter full number with country code'
              : 'Plans unlock at 10 digits'}
          </p>
          <p className="mt-1 text-xs y2p-muted max-w-[280px] mx-auto leading-relaxed">
            Once entered, U2Pay queries live Mobile Number Portability (MNP) data to detect the active operator and telecom circle.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-4 animate-fade-in">
          {/* Live MNP Operator & Circle Card */}
          <div className="y2p-card rounded-3xl p-4 space-y-3">
            {mnpLoading ? (
              <div className="flex items-center gap-3 py-1">
                <div className="w-11 h-11 rounded-2xl y2p-soft border flex items-center justify-center shrink-0">
                  <Loader2 className="w-5 h-5 text-[#4F46E5] dark:text-indigo-300 animate-spin" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">
                    Checking live MNP registry...
                  </p>
                  <p className="text-xs y2p-muted truncate tabular-nums">
                    Resolving current operator & circle for {parsedPhone.e164}
                  </p>
                </div>
              </div>
            ) : activeOperator ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-2xl text-white font-bold text-sm flex items-center justify-center shrink-0 ${activeOperator.accentColor}`}
                  >
                    {activeOperator.shortCode}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold y2p-text truncate">
                      {activeOperator.name}
                    </p>
                    <p className="text-xs y2p-muted truncate">
                      {activeOperator.circle}
                      <span aria-hidden="true"> · </span>
                      {mnpResult && !isManualOverride
                        ? mnpResult.isPorted
                          ? `Ported MNP${mnpResult.originalOperator ? ` (from ${mnpResult.originalOperator})` : ''}`
                          : 'Live MNP verified'
                        : 'Selected manually'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleRefreshMnp}
                    aria-label="Refresh live MNP lookup"
                    title="Re-check live MNP"
                    className="min-h-[38px] min-w-[38px] rounded-xl y2p-soft border hover:opacity-85 y2p-text-secondary inline-flex items-center justify-center transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOperatorPicker((v) => !v)}
                    className="min-h-[38px] px-3 rounded-xl y2p-soft border hover:opacity-85 text-xs font-semibold y2p-text-secondary inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    Change
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        showOperatorPicker ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">
                    Select Operator & Circle
                  </p>
                  <p className="text-xs y2p-muted truncate tabular-nums">
                    {parsedPhone.e164} · Live MNP unavailable
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshMnp}
                  className="min-h-[38px] px-3 rounded-xl y2p-soft border hover:opacity-85 text-xs font-semibold y2p-text-secondary inline-flex items-center gap-1.5 transition-colors shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry MNP
                </button>
              </div>
            )}

            {/* Live MNP API status / error notice (no mock fallback) */}
            {mnpError && !mnpLoading && (
              <div className="rounded-2xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 p-3 text-xs space-y-1.5">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      {mnpError.code === 'MNP_API_NOT_CONFIGURED'
                        ? 'Live MNP API credentials required'
                        : 'Live MNP lookup unavailable'}
                    </p>
                    <p className="mt-0.5 text-amber-800/90 dark:text-amber-200/80 leading-relaxed">
                      {mnpError.message}
                    </p>
                    {mnpError.requiredSecrets && mnpError.requiredSecrets.length > 0 && (
                      <p className="mt-1 font-mono text-[11px] text-amber-900 dark:text-amber-100">
                        Secrets: {mnpError.requiredSecrets.join(', ')}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Manual Operator & Telecom Circle Picker (shown automatically when MNP fails/unconfigured, or via Change button) */}
            {(showOperatorPicker || (!mnpLoading && !activeOperator)) && (
              <div className="pt-3 border-t y2p-divider space-y-3">
                <div>
                  <p className="text-[11px] font-semibold y2p-text-secondary mb-2">
                    Select Operator
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {CANONICAL_OPERATORS.map((op, idx) => {
                      const selected = activeOperator?.name === op.name;
                      return (
                        <button
                          key={op.code}
                          type="button"
                          onClick={() => {
                            setManualOperatorIndex(idx);
                            if (!manualCircle && !mnpResult?.circle) {
                              setManualCircle('Maharashtra & Goa');
                            }
                          }}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-left transition-colors flex items-center gap-2 ${
                            selected
                              ? 'border-[#4F46E5] bg-indigo-50/70 dark:bg-indigo-500/15 special:bg-indigo-500/12'
                              : 'y2p-divider hover:bg-slate-50 dark:hover:bg-white/5 special:hover:bg-white/50'
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg text-white text-[11px] font-bold flex items-center justify-center shrink-0 ${op.accentColor}`}
                          >
                            {op.shortCode}
                          </span>
                          <span className="text-xs font-bold y2p-text truncate">
                            {op.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="recharge-circle-select"
                    className="block text-[11px] font-semibold y2p-text-secondary mb-1.5"
                  >
                    Telecom Circle
                  </label>
                  <select
                    id="recharge-circle-select"
                    value={
                      manualCircle ||
                      mnpResult?.circle ||
                      (intlMode ? 'International' : 'Maharashtra & Goa')
                    }
                    onChange={(e) => {
                      setManualCircle(e.target.value);
                      if (manualOperatorIndex === null && !mnpResult) {
                        setManualOperatorIndex(0);
                      }
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl y2p-input border text-xs font-semibold y2p-text outline-none"
                  >
                    {intlMode && <option value="International">International</option>}
                    {INDIAN_TELECOM_CIRCLES.map((circleName) => (
                      <option key={circleName} value={circleName}>
                        {circleName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Plans unlocked once operator & circle are resolved or chosen */}
          {activeOperator && (
            <>
              {/* Categorized Plan Tabs */}
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-white/10 special:bg-white/45 rounded-2xl">
                {CATEGORIES.map((category) => (
                  <button
                    key={category}
                    type="button"
                    onClick={() => {
                      setActiveCategory(category);
                      setError(null);
                    }}
                    className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                      activeCategory === category
                        ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
                        : 'y2p-text-secondary hover:y2p-text'
                    }`}
                  >
                    {category}
                  </button>
                ))}
              </div>

              {/* Plan Cards */}
              <div className="space-y-2.5 pb-2">
                {filteredPlans.map((plan) => {
                  const isSelected = selectedPlan?.id === plan.id;
                  const tooExpensive = plan.price > balance;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => {
                        setSelectedPlan(plan);
                        setError(null);
                      }}
                      className={`w-full text-left y2p-card y2p-card-interactive rounded-2xl p-4 transition-all active:scale-[0.99] ${
                        isSelected
                          ? 'border-[#4F46E5]! ring-2 ring-[#4F46E5]/20'
                          : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs y2p-muted">
                            <Wifi className="w-3.5 h-3.5 text-[#4F46E5] dark:text-indigo-400 shrink-0" />
                            <span className="font-semibold y2p-text">
                              {plan.data}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{plan.validity}</span>
                          </div>
                          <p className="mt-1.5 text-xs y2p-muted">
                            {plan.calls}
                          </p>
                          {plan.highlight && (
                            <p className="mt-1 text-[11px] font-semibold text-[#059669] dark:text-emerald-400">
                              {plan.highlight}
                            </p>
                          )}
                          {tooExpensive && (
                            <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                              Exceeds current wallet balance
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span className="text-xl font-extrabold y2p-text tabular-nums">
                            {formatMoney(plan.price, currency, { decimals: 0 })}
                          </span>
                          <span
                            className={`w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
                              isSelected
                                ? 'bg-[#4F46E5] border-[#4F46E5] text-white'
                                : 'border-slate-300 dark:border-white/25 text-transparent'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </SheetContainer>
  );
}
