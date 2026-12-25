import { useMemo, useState } from 'react';
import {
  Building,
  CalendarClock,
  ChevronRight,
  GraduationCap,
  Landmark,
  Loader2,
} from 'lucide-react';
import { FEE_INSTITUTIONS } from '../data/mockData';
import type {
  CurrencyConfig,
  FeeCategoryId,
  FeeInstitution,
} from '../types/wallet';
import { formatMoney } from '../utils/format';
import { AmcUserCard } from './AmcUserCard';
import { SheetContainer } from './SheetContainer';

interface FeePaymentsProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  onPayFee: (payload: {
    institution: FeeInstitution;
    referenceIdInput: string;
    amount: number;
  }) => Promise<boolean>;
}

const FEE_TABS: Array<{
  id: FeeCategoryId | 'amc';
  label: string;
  icon: typeof GraduationCap;
}> = [
  { id: 'education', label: 'Education', icon: GraduationCap },
  { id: 'society', label: 'Society', icon: Building },
  { id: 'municipal', label: 'Municipal', icon: Landmark },
  { id: 'amc', label: 'AMC', icon: CalendarClock },
];

export function FeePayments({
  isOpen,
  onClose,
  balance,
  currency,
  onPayFee,
}: FeePaymentsProps) {
  const [category, setCategory] = useState<FeeCategoryId | 'amc'>('education');
  const [selectedInstitution, setSelectedInstitution] =
    useState<FeeInstitution | null>(null);
  const [unitId, setUnitId] = useState('');
  const [summaryReady, setSummaryReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const institutions = useMemo(
    () => (category === 'amc' ? [] : FEE_INSTITUTIONS.filter((item) => item.category === category)),
    [category]
  );

  const resetAndClose = () => {
    setSelectedInstitution(null);
    setUnitId('');
    setSummaryReady(false);
    setSubmitting(false);
    setError(null);
    onClose();
  };

  const handlePreviewSummary = () => {
    if (!selectedInstitution) return;
    if (unitId.trim().length < 3) {
      setError(`Enter a valid ${selectedInstitution.idLabel.toLowerCase()}.`);
      return;
    }
    setError(null);
    setSummaryReady(true);
  };

  const handleConfirm = async () => {
    if (!selectedInstitution || !summaryReady || submitting) return;
    if (selectedInstitution.defaultAmount > balance) {
      setError(
        `Insufficient wallet balance. Available: ${formatMoney(balance, currency)}.`
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const ok = await onPayFee({
        institution: selectedInstitution,
        referenceIdInput: unitId.trim(),
        amount: selectedInstitution.defaultAmount,
      });
      if (ok) {
        resetAndClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={resetAndClose}
      title="Fee Payments"
      subtitle="Tuition, society maintenance & municipal fees"
      fullHeight
      footer={
        selectedInstitution && summaryReady ? (
          <div className="space-y-2">
            {error && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirm()}
              className="w-full min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Authorizing…</span>
                </>
              ) : (
                `Pay ${formatMoney(selectedInstitution.defaultAmount, currency)} from Wallet`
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
      {/* Category Selector */}
      <div className="grid grid-cols-4 gap-1 p-1 bg-slate-200/70 dark:bg-white/10 special:bg-white/45 rounded-2xl">
        {FEE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = category === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setCategory(tab.id);
                setSelectedInstitution(null);
                setUnitId('');
                setSummaryReady(false);
                setError(null);
              }}
              className={`min-h-[42px] rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-all whitespace-nowrap ${
                active
                  ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
                  : 'y2p-text-secondary hover:y2p-text'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {category === 'amc' ? (
        <AmcUserCard />
      ) : (
        <>
      {/* Institution Selector */}
      <div className="mt-4">
        <p className="text-xs font-semibold y2p-muted mb-2 px-1">
          Select Institution
        </p>
        <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
          {institutions.map((inst) => {
            const active = selectedInstitution?.id === inst.id;
            return (
              <button
                key={inst.id}
                type="button"
                onClick={() => {
                  setSelectedInstitution(inst);
                  setUnitId('');
                  setSummaryReady(false);
                  setError(null);
                }}
                className={`w-full min-h-[68px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors ${
                  active
                    ? 'bg-indigo-50/70 dark:bg-indigo-500/15 special:bg-indigo-500/12'
                    : 'hover:bg-slate-50/70 dark:hover:bg-white/5 special:hover:bg-white/40'
                }`}
              >
                <div className="min-w-0">
                  <p
                    className={`text-sm font-bold truncate ${
                      active ? 'text-[#4F46E5] dark:text-indigo-300' : 'y2p-text'
                    }`}
                  >
                    {inst.name}
                  </p>
                  <p className="text-xs y2p-muted mt-0.5 truncate">
                    {inst.city} · {inst.termLabel}
                  </p>
                </div>
                <ChevronRight
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#4F46E5] dark:text-indigo-300' : 'y2p-muted'
                  }`}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Student / Unit ID Entry */}
      {selectedInstitution && (
        <div className="mt-4 y2p-card rounded-3xl p-4 animate-fade-in">
          <label
            htmlFor="fee-unit-id"
            className="block text-xs font-semibold y2p-text-secondary mb-1.5"
          >
            {selectedInstitution.idLabel}
          </label>
          <input
            id="fee-unit-id"
            type="text"
            placeholder={selectedInstitution.idPlaceholder}
            value={unitId}
            onChange={(e) => {
              setUnitId(e.target.value);
              setSummaryReady(false);
              setError(null);
            }}
            className="w-full min-h-[48px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-semibold y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal tabular-nums transition-colors"
          />

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setUnitId(selectedInstitution.sampleId);
                setError(null);
              }}
              className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 min-h-[32px] tabular-nums"
            >
              Sample: {selectedInstitution.sampleId}
            </button>
            <button
              type="button"
              onClick={handlePreviewSummary}
              className="min-h-[40px] px-4 rounded-xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
            >
              Review Fee
            </button>
          </div>

          {error && !summaryReady && (
            <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
          )}
        </div>
      )}

      {/* Fee Summary Card */}
      {selectedInstitution && summaryReady && (
        <div className="mt-4 y2p-card rounded-3xl p-5 border-emerald-200! dark:border-emerald-400/30! animate-fade-in">
          <div className="flex items-start justify-between gap-3 pb-3.5 border-b y2p-divider">
            <div>
              <p className="text-xs font-medium y2p-muted">
                Total Payable
              </p>
              <p className="mt-1 text-3xl font-extrabold y2p-text tabular-nums">
                {formatMoney(selectedInstitution.defaultAmount, currency)}
              </p>
            </div>
            <span className="text-xs font-semibold text-[#059669] dark:text-emerald-400">
              Zero fee
            </span>
          </div>

          <div className="mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="y2p-muted">Institution</span>
              <span className="font-semibold y2p-text">
                {selectedInstitution.name}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="y2p-muted">Category</span>
              <span className="font-semibold y2p-text">
                {selectedInstitution.termLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="y2p-muted">
                {selectedInstitution.idLabel}
              </span>
              <span className="font-semibold y2p-text tabular-nums">
                {unitId.trim()}
              </span>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </SheetContainer>
  );
}
