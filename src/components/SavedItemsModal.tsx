import { useEffect, useState } from 'react';
import {
  Bookmark,
  Plus,
  SendHorizontal,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  ActiveModal,
  CurrencyConfig,
  SavedItemCategory,
  SavedItemRecord,
} from '../types/wallet';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface SavedItemsModalProps {
  isOpen: boolean;
  onClose: () => void;
  ownerUid: string;
  currency: CurrencyConfig;
  onOpenAction: (modal: ActiveModal) => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

const CATEGORY_META: Record<
  SavedItemCategory,
  { label: string; targetModal: ActiveModal; icon: typeof Bookmark; tint: string }
> = {
  payee: {
    label: 'Payee',
    targetModal: 'p2p',
    icon: SendHorizontal,
    tint: 'bg-indigo-50 dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300',
  },
  biller: {
    label: 'Biller',
    targetModal: 'bills',
    icon: Zap,
    tint: 'bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300',
  },
  recharge: {
    label: 'Recharge',
    targetModal: 'recharge',
    icon: Smartphone,
    tint: 'bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-300',
  },
  shortcut: {
    label: 'Shortcut',
    targetModal: 'p2p',
    icon: Bookmark,
    tint: 'bg-emerald-50 dark:bg-emerald-500/15 text-[#10B981] dark:text-emerald-300',
  },
};

export function SavedItemsModal({
  isOpen,
  onClose,
  ownerUid,
  currency,
  onOpenAction,
  onNotify,
}: SavedItemsModalProps) {
  const [items, setItems] = useState<SavedItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<SavedItemCategory>('payee');
  const [target, setTarget] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !ownerUid) return;
    setLoading(true);
    const q = query(
      collection(db, 'users', ownerUid, 'savedItems'),
      where('ownerId', '==', ownerUid),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: SavedItemRecord[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              itemId: String(d.itemId || docSnap.id),
              ownerId: String(d.ownerId || ownerUid),
              title: String(d.title || 'Saved Item'),
              category:
                d.category === 'biller' ||
                d.category === 'recharge' ||
                d.category === 'shortcut'
                  ? d.category
                  : 'payee',
              target: String(d.target || ''),
              subtitle: typeof d.subtitle === 'string' ? d.subtitle : undefined,
              amount: typeof d.amount === 'number' ? d.amount : undefined,
              createdAt: toIso(d.createdAt),
              updatedAt: toIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        setItems(list);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load saved items:', err);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [isOpen, ownerUid]);

  const handleSaveItem = async () => {
    const cleanTitle = title.trim().slice(0, 80);
    const cleanTarget = target.trim().slice(0, 100);
    const parsedAmount = amountInput.trim() ? Number(amountInput) : undefined;

    if (cleanTitle.length < 2) {
      setError('Enter a name for this saved item.');
      return;
    }
    if (!cleanTarget) {
      setError('Enter a handle, mobile number, or consumer ID.');
      return;
    }
    if (
      parsedAmount !== undefined &&
      (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 1000000)
    ) {
      setError('Enter a valid amount or leave it blank.');
      return;
    }

    setSaving(true);
    setError(null);
    const itemId = `sav_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    try {
      const payload: Record<string, unknown> = {
        itemId,
        ownerId: ownerUid,
        title: cleanTitle,
        category,
        target: cleanTarget,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (parsedAmount !== undefined) {
        payload.amount = Math.round(parsedAmount * 100) / 100;
      }

      await setDoc(doc(db, 'users', ownerUid, 'savedItems', itemId), payload);
      setTitle('');
      setTarget('');
      setAmountInput('');
      setShowAdd(false);
      onNotify(`Saved "${cleanTitle}"`, 'success');
    } catch {
      setError('Could not save item right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: SavedItemRecord) => {
    try {
      await deleteDoc(doc(db, 'users', ownerUid, 'savedItems', item.itemId));
      onNotify(`Removed "${item.title}"`, 'info');
    } catch {
      onNotify('Could not remove saved item.', 'error');
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="Saved Items"
      subtitle="Quick access to bookmarked payees, billers & shortcuts"
      fullHeight
    >
      <div className="space-y-4 pb-4">
        <button
          type="button"
          onClick={() => {
            setShowAdd((prev) => !prev);
            setError(null);
          }}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
        >
          <Plus className="w-4 h-4" />
          {showAdd ? 'Hide Form' : 'Save New Payment Item'}
        </button>

        {showAdd && (
          <div className="y2p-card rounded-3xl p-4 space-y-3 animate-fade-in">
            <div>
              <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                Category
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['payee', 'biller', 'recharge', 'shortcut'] as SavedItemCategory[]).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`min-h-[38px] rounded-xl text-[11px] font-bold capitalize transition-colors ${
                        category === cat
                          ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white'
                          : 'y2p-soft border y2p-muted'
                      }`}
                    >
                      {CATEGORY_META[cat].label}
                    </button>
                  )
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                Label
              </label>
              <input
                type="text"
                maxLength={80}
                placeholder="Home Electricity, Mom Recharge…"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setError(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                Handle / Number / Consumer ID
              </label>
              <input
                type="text"
                maxLength={100}
                placeholder="@alex.u2pay or 9876543210"
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setError(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                Default Amount (optional)
              </label>
              <input
                type="number"
                min="1"
                step="any"
                placeholder="499"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-2xl y2p-input outline-none text-sm tabular-nums y2p-text"
              />
            </div>

            {error && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveItem()}
              className="w-full min-h-[46px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors"
            >
              {saving ? 'Saving…' : 'Save Item'}
            </button>
          </div>
        )}

        {loading ? (
          <div className="y2p-card rounded-3xl p-6 text-center">
            <p className="text-xs y2p-muted">Loading saved items…</p>
          </div>
        ) : items.length === 0 ? (
          <div className="y2p-card rounded-3xl p-6 text-center space-y-2">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
              <Bookmark className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold y2p-text">No saved items yet</p>
            <p className="text-xs y2p-muted">
              Bookmark frequent payees, billers, or recharge numbers for one-tap access.
            </p>
          </div>
        ) : (
          <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
            {items.map((item) => {
              const meta = CATEGORY_META[item.category];
              const Icon = meta.icon;
              return (
                <div key={item.itemId} className="px-4 py-3.5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAction(meta.targetModal);
                    }}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                  >
                    <div
                      className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${meta.tint}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold y2p-text truncate">{item.title}</p>
                      <p className="text-[11px] y2p-muted truncate">
                        {meta.label} · {item.target}
                        {item.amount ? ` · ${formatMoney(item.amount, currency)}` : ''}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete(item)}
                    aria-label={`Remove ${item.title}`}
                    className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center y2p-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SheetContainer>
  );
}
