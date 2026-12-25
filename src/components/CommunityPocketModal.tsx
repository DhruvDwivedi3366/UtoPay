import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  Copy,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import type {
  CommunityPocket,
  CommunityPocketEntry,
  CommunityPocketMember,
  CurrencyConfig,
  ReceiptRecord,
  UserProfile,
} from '../types/wallet';
import { formatMoney, formatRelativeDate, generateReferenceId } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface CommunityPocketModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  personalBalance: number;
  currency: CurrencyConfig;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
  onPersistReceipt?: (payload: Omit<ReceiptRecord, 'id' | 'timestamp'>) => Promise<ReceiptRecord>;
}

function toIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `CPK-${suffix}`;
}

export function CommunityPocketModal({
  isOpen,
  onClose,
  userProfile,
  personalBalance,
  currency,
  onNotify,
  onPersistReceipt,
}: CommunityPocketModalProps) {
  const [pockets, setPockets] = useState<CommunityPocket[]>([]);
  const [loadingPockets, setLoadingPockets] = useState(true);
  const [selectedPocketId, setSelectedPocketId] = useState<string | null>(null);
  const [members, setMembers] = useState<CommunityPocketMember[]>([]);
  const [entries, setEntries] = useState<CommunityPocketEntry[]>([]);

  const [mode, setMode] = useState<'list' | 'create' | 'join'>('list');
  const [pocketTab, setPocketTab] = useState<'activity' | 'members'>('activity');
  const [actionMode, setActionMode] = useState<'none' | 'contribute' | 'spend'>('none');

  // Create form
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');

  // Join form
  const [inviteInput, setInviteInput] = useState('');

  // Contribute / Spend form
  const [amountInput, setAmountInput] = useState('');
  const [purposeInput, setPurposeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedPocket = useMemo(
    () => pockets.find((p) => p.pocketId === selectedPocketId) || null,
    [pockets, selectedPocketId]
  );

  // Subscribe to all pockets where the current user is a member
  useEffect(() => {
    if (!isOpen || !userProfile.uid) return;
    setLoadingPockets(true);

    const pocketsQuery = query(
      collection(db, 'communityPockets'),
      where('memberUids', 'array-contains', userProfile.uid),
      limit(25)
    );

    const unsub = onSnapshot(
      pocketsQuery,
      (snap) => {
        const items: CommunityPocket[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              pocketId: String(d.pocketId || docSnap.id),
              name: String(d.name || 'Community Pocket'),
              description: typeof d.description === 'string' ? d.description : undefined,
              inviteCode: String(d.inviteCode || ''),
              creatorUid: String(d.creatorUid || ''),
              creatorName: String(d.creatorName || ''),
              balance: Number(d.balance) || 0,
              totalContributed: Number(d.totalContributed) || 0,
              totalSpent: Number(d.totalSpent) || 0,
              memberUids: Array.isArray(d.memberUids) ? d.memberUids.map(String) : [],
              createdAt: toIso(d.createdAt),
              updatedAt: toIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

        setPockets(items);
        setLoadingPockets(false);
      },
      (err) => {
        console.error('Failed to load Community Pockets:', err);
        setLoadingPockets(false);
      }
    );

    return () => unsub();
  }, [isOpen, userProfile.uid]);

  // Subscribe to members and entries of the currently selected pocket
  useEffect(() => {
    if (!isOpen || !selectedPocketId) {
      setMembers([]);
      setEntries([]);
      return;
    }

    const membersQuery = query(
      collection(db, 'communityPockets', selectedPocketId, 'members'),
      limit(25)
    );
    const entriesQuery = query(
      collection(db, 'communityPockets', selectedPocketId, 'entries'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );

    const unsubMembers = onSnapshot(
      membersQuery,
      (snap) => {
        const list: CommunityPocketMember[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              pocketId: String(d.pocketId || selectedPocketId),
              uid: String(d.uid || docSnap.id),
              displayName: String(d.displayName || 'Member'),
              initials: String(d.initials || 'M'),
              role: (d.role === 'owner' ? 'owner' : 'member') as CommunityPocketMember['role'],
              contributedTotal: Number(d.contributedTotal) || 0,
              spentTotal: Number(d.spentTotal) || 0,
              joinedAt: toIso(d.joinedAt),
              updatedAt: toIso(d.updatedAt),
            };
          })
          .sort((a, b) => b.contributedTotal - a.contributedTotal);
        setMembers(list);
      },
      (err) => console.error('Failed to load pocket members:', err)
    );

    const unsubEntries = onSnapshot(
      entriesQuery,
      (snap) => {
        const list: CommunityPocketEntry[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            entryId: String(d.entryId || docSnap.id),
            pocketId: String(d.pocketId || selectedPocketId),
            actorUid: String(d.actorUid || ''),
            actorName: String(d.actorName || 'Member'),
            actorInitials: String(d.actorInitials || 'M'),
            type: (d.type === 'spend' ? 'spend' : 'contribute') as CommunityPocketEntry['type'],
            amount: Number(d.amount) || 0,
            purpose: String(d.purpose || ''),
            balanceAfter: Number(d.balanceAfter) || 0,
            createdAt: toIso(d.createdAt),
          };
        });
        setEntries(list);
      },
      (err) => console.error('Failed to load pocket entries:', err)
    );

    return () => {
      unsubMembers();
      unsubEntries();
    };
  }, [isOpen, selectedPocketId]);

  const handleClose = () => {
    setFormError(null);
    setActionMode('none');
    setMode('list');
    setSelectedPocketId(null);
    onClose();
  };

  const handleCopyInvite = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      onNotify(`Invite code ${code} copied`, 'success');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      onNotify(`Invite code: ${code}`, 'info');
    }
  };

  const handleCreatePocket = async () => {
    const trimmedName = newName.trim().slice(0, 60);
    const trimmedDesc = newDescription.trim().slice(0, 140);
    if (trimmedName.length < 2) {
      setFormError('Enter a pocket name (at least 2 characters).');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    const pocketId = `pkt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const inviteCode = generateInviteCode();

    try {
      await runTransaction(db, async (tx) => {
        const pocketRef = doc(db, 'communityPockets', pocketId);
        const inviteRef = doc(db, 'communityPocketInvites', inviteCode);
        const memberRef = doc(db, 'communityPockets', pocketId, 'members', userProfile.uid);

        const pocketPayload: Record<string, unknown> = {
          pocketId,
          name: trimmedName,
          inviteCode,
          creatorUid: userProfile.uid,
          creatorName: userProfile.displayName.slice(0, 80),
          balance: 0,
          totalContributed: 0,
          totalSpent: 0,
          memberUids: [userProfile.uid],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (trimmedDesc) {
          pocketPayload.description = trimmedDesc;
        }

        tx.set(pocketRef, pocketPayload);
        tx.set(inviteRef, {
          inviteCode,
          pocketId,
          pocketName: trimmedName,
          creatorUid: userProfile.uid,
          creatorName: userProfile.displayName.slice(0, 80),
          createdAt: serverTimestamp(),
        });
        tx.set(memberRef, {
          pocketId,
          uid: userProfile.uid,
          displayName: userProfile.displayName.slice(0, 80),
          initials: userProfile.initials.slice(0, 3),
          role: 'owner',
          contributedTotal: 0,
          spentTotal: 0,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      setNewName('');
      setNewDescription('');
      setMode('list');
      setSelectedPocketId(pocketId);
      onNotify(`Created "${trimmedName}" Community Pocket`, 'success');
    } catch (err) {
      console.error('Create Community Pocket failed:', err);
      setFormError('Could not create Community Pocket right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoinPocket = async () => {
    const cleanCode = inviteInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 4) {
      setFormError('Enter a valid Community Pocket invite code (e.g., CPK-7F29A1).');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const inviteSnap = await getDoc(doc(db, 'communityPocketInvites', cleanCode));
      if (!inviteSnap.exists()) {
        setFormError('No Community Pocket found for that invite code.');
        setSubmitting(false);
        return;
      }

      const targetPocketId = String(inviteSnap.data().pocketId || '');
      if (!targetPocketId) {
        setFormError('Invalid invite record.');
        setSubmitting(false);
        return;
      }

      await runTransaction(db, async (tx) => {
        const pocketRef = doc(db, 'communityPockets', targetPocketId);
        const memberRef = doc(db, 'communityPockets', targetPocketId, 'members', userProfile.uid);

        const pocketSnap = await tx.get(pocketRef);
        if (!pocketSnap.exists()) {
          throw new Error('This Community Pocket no longer exists.');
        }

        const pData = pocketSnap.data();
        const existingUids: string[] = Array.isArray(pData.memberUids)
          ? pData.memberUids.map(String)
          : [];

        if (existingUids.includes(userProfile.uid)) {
          return;
        }
        if (existingUids.length >= 25) {
          throw new Error('This Community Pocket has reached its 25-member limit.');
        }

        tx.update(pocketRef, {
          memberUids: [...existingUids, userProfile.uid],
          updatedAt: serverTimestamp(),
        });
        tx.set(memberRef, {
          pocketId: targetPocketId,
          uid: userProfile.uid,
          displayName: userProfile.displayName.slice(0, 80),
          initials: userProfile.initials.slice(0, 3),
          role: 'member',
          contributedTotal: 0,
          spentTotal: 0,
          joinedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      setInviteInput('');
      setMode('list');
      setSelectedPocketId(targetPocketId);
      onNotify('Joined Community Pocket', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to join pocket right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePocketTransaction = async () => {
    if (!selectedPocket || actionMode === 'none') return;

    const amount = Math.round(Number(amountInput) * 100) / 100;
    const purpose =
      purposeInput.trim().slice(0, 100) ||
      (actionMode === 'contribute' ? 'Member contribution' : 'Shared pocket expense');

    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
      setFormError(`Enter a valid amount up to ${formatMoney(100000, currency)}.`);
      return;
    }

    if (actionMode === 'contribute' && personalBalance < amount) {
      setFormError(
        `Insufficient personal wallet balance (${formatMoney(personalBalance, currency)}).`
      );
      return;
    }

    if (actionMode === 'spend' && selectedPocket.balance < amount) {
      setFormError(
        `Insufficient collective pocket balance (${formatMoney(selectedPocket.balance, currency)}).`
      );
      return;
    }

    setSubmitting(true);
    setFormError(null);

    const entryId = `cpe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const isContribute = actionMode === 'contribute';

    try {
      await runTransaction(db, async (tx) => {
        const pocketRef = doc(db, 'communityPockets', selectedPocket.pocketId);
        const memberRef = doc(
          db,
          'communityPockets',
          selectedPocket.pocketId,
          'members',
          userProfile.uid
        );
        const entryRef = doc(db, 'communityPockets', selectedPocket.pocketId, 'entries', entryId);
        const userRef = doc(db, 'users', userProfile.uid);

        const pocketSnap = await tx.get(pocketRef);
        const memberSnap = await tx.get(memberRef);
        const userSnap = isContribute ? await tx.get(userRef) : null;

        if (!pocketSnap.exists()) throw new Error('Community Pocket not found.');

        const pData = pocketSnap.data();
        const currentPocketBal = Number(pData.balance) || 0;
        const currentContributed = Number(pData.totalContributed) || 0;
        const currentSpent = Number(pData.totalSpent) || 0;

        if (isContribute) {
          if (!userSnap?.exists()) throw new Error('Personal wallet not found.');
          const myBal = Number(userSnap.data().balance) || 0;
          if (myBal < amount) {
            throw new Error(`Insufficient wallet balance (${formatMoney(myBal, currency)}).`);
          }
          const nextPersonalBal = Math.round((myBal - amount) * 100) / 100;
          const nextPocketBal = Math.round((currentPocketBal + amount) * 100) / 100;

          tx.update(userRef, {
            balance: nextPersonalBal,
            updatedAt: serverTimestamp(),
          });
          tx.update(pocketRef, {
            balance: nextPocketBal,
            totalContributed: Math.round((currentContributed + amount) * 100) / 100,
            updatedAt: serverTimestamp(),
          });

          if (memberSnap.exists()) {
            const prevMemberContrib = Number(memberSnap.data().contributedTotal) || 0;
            tx.update(memberRef, {
              displayName: userProfile.displayName.slice(0, 80),
              initials: userProfile.initials.slice(0, 3),
              contributedTotal: Math.round((prevMemberContrib + amount) * 100) / 100,
              updatedAt: serverTimestamp(),
            });
          }

          tx.set(entryRef, {
            entryId,
            pocketId: selectedPocket.pocketId,
            actorUid: userProfile.uid,
            actorName: userProfile.displayName.slice(0, 80),
            actorInitials: userProfile.initials.slice(0, 3),
            type: 'contribute',
            amount,
            purpose,
            balanceAfter: nextPocketBal,
            createdAt: serverTimestamp(),
          });
        } else {
          if (currentPocketBal < amount) {
            throw new Error(
              `Insufficient pocket balance (${formatMoney(currentPocketBal, currency)}).`
            );
          }
          const nextPocketBal = Math.round((currentPocketBal - amount) * 100) / 100;

          tx.update(pocketRef, {
            balance: nextPocketBal,
            totalSpent: Math.round((currentSpent + amount) * 100) / 100,
            updatedAt: serverTimestamp(),
          });

          if (memberSnap.exists()) {
            const prevMemberSpent = Number(memberSnap.data().spentTotal) || 0;
            tx.update(memberRef, {
              displayName: userProfile.displayName.slice(0, 80),
              initials: userProfile.initials.slice(0, 3),
              spentTotal: Math.round((prevMemberSpent + amount) * 100) / 100,
              updatedAt: serverTimestamp(),
            });
          }

          tx.set(entryRef, {
            entryId,
            pocketId: selectedPocket.pocketId,
            actorUid: userProfile.uid,
            actorName: userProfile.displayName.slice(0, 80),
            actorInitials: userProfile.initials.slice(0, 3),
            type: 'spend',
            amount,
            purpose,
            balanceAfter: nextPocketBal,
            createdAt: serverTimestamp(),
          });
        }
      });

      if (isContribute && onPersistReceipt) {
        await onPersistReceipt({
          referenceId: generateReferenceId('CPK'),
          type: 'community_contribute',
          title: `Contributed to ${selectedPocket.name}`,
          counterparty: selectedPocket.name,
          subtitle: purpose,
          amount,
          direction: 'debit',
          status: 'Completed',
          paymentMethod: 'U2Pay Wallet',
        }).catch(() => null);
      }

      setAmountInput('');
      setPurposeInput('');
      setActionMode('none');
      onNotify(
        isContribute
          ? `Added ${formatMoney(amount, currency)} to ${selectedPocket.name}`
          : `Spent ${formatMoney(amount, currency)} from ${selectedPocket.name}`,
        'success'
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Transaction failed. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={handleClose}
      title={selectedPocket ? selectedPocket.name : 'Community Pocket'}
      subtitle={
        selectedPocket
          ? `${selectedPocket.memberUids.length} ${selectedPocket.memberUids.length === 1 ? 'member' : 'members'} · Shared wallet`
          : 'Pool, track & spend together from a collective balance'
      }
      fullHeight
    >
      {/* Selected Pocket Detail View */}
      {selectedPocket ? (
        <div className="space-y-4 pb-4">
          <button
            type="button"
            onClick={() => {
              setSelectedPocketId(null);
              setActionMode('none');
              setFormError(null);
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline"
          >
            <ChevronLeft className="w-4 h-4" />
            All Community Pockets
          </button>

          {/* Collective Balance Hero */}
          <div className="rounded-3xl bg-[#0B1120] text-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-slate-300 font-medium">Collective Balance</p>
                <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums">
                  {formatMoney(selectedPocket.balance, currency)}
                </p>
                <p className="mt-1.5 text-[11px] text-slate-300 tabular-nums">
                  Pooled {formatMoney(selectedPocket.totalContributed, currency)} · Spent{' '}
                  {formatMoney(selectedPocket.totalSpent, currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyInvite(selectedPocket.inviteCode)}
                className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
              >
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-300" />
                )}
                <span className="font-mono">{selectedPocket.inviteCode}</span>
              </button>
            </div>

            {selectedPocket.description && (
              <p className="text-xs text-slate-300 leading-relaxed">
                {selectedPocket.description}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setActionMode((prev) => (prev === 'contribute' ? 'none' : 'contribute'));
                  setFormError(null);
                }}
                className="min-h-[46px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
              >
                <ArrowDownLeft className="w-4 h-4" />
                Contribute
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionMode((prev) => (prev === 'spend' ? 'none' : 'spend'));
                  setFormError(null);
                }}
                className="min-h-[46px] rounded-2xl bg-white/12 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
              >
                <ArrowUpRight className="w-4 h-4" />
                Spend
              </button>
            </div>
          </div>

          {/* Inline Contribute / Spend Form */}
          {actionMode !== 'none' && (
            <div className="y2p-card rounded-3xl p-4 space-y-3 animate-fade-in">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold y2p-text">
                  {actionMode === 'contribute'
                    ? 'Contribute from your wallet'
                    : 'Spend from collective balance'}
                </p>
                <span className="text-[11px] y2p-muted tabular-nums">
                  Available:{' '}
                  {formatMoney(
                    actionMode === 'contribute' ? personalBalance : selectedPocket.balance,
                    currency
                  )}
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                  Amount ({currency.code})
                </label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  placeholder="500"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setFormError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-bold tabular-nums y2p-text"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                  {actionMode === 'contribute' ? 'Note (optional)' : 'Purpose / Merchant'}
                </label>
                <input
                  type="text"
                  maxLength={100}
                  placeholder={
                    actionMode === 'contribute'
                      ? 'Monthly pool share'
                      : 'Dinner split / electricity bill'
                  }
                  value={purposeInput}
                  onChange={(e) => {
                    setPurposeInput(e.target.value);
                    setFormError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text"
                />
              </div>

              {formError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActionMode('none');
                    setFormError(null);
                  }}
                  className="min-h-[44px] px-4 rounded-2xl y2p-soft border text-xs font-semibold y2p-text"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePocketTransaction()}
                  className="flex-1 min-h-[44px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold transition-colors"
                >
                  {submitting
                    ? 'Processing…'
                    : actionMode === 'contribute'
                      ? 'Confirm Contribution'
                      : 'Confirm Spend'}
                </button>
              </div>
            </div>
          )}

          {/* Activity / Members Segmented Switch */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl y2p-soft border">
            <button
              type="button"
              onClick={() => setPocketTab('activity')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                pocketTab === 'activity'
                  ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white'
                  : 'y2p-muted hover:y2p-text'
              }`}
            >
              Activity ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setPocketTab('members')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                pocketTab === 'members'
                  ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white'
                  : 'y2p-muted hover:y2p-text'
              }`}
            >
              Members ({members.length})
            </button>
          </div>

          {pocketTab === 'activity' ? (
            entries.length === 0 ? (
              <div className="y2p-card rounded-3xl p-6 text-center">
                <p className="text-sm font-bold y2p-text">No pocket activity yet</p>
                <p className="mt-1 text-xs y2p-muted">
                  Contribute funds or record a shared expense to get started.
                </p>
              </div>
            ) : (
              <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
                {entries.map((entry) => {
                  const isAdd = entry.type === 'contribute';
                  return (
                    <div key={entry.entryId} className="px-4 py-3.5 flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                          isAdd
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-[#10B981]'
                            : 'bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {isAdd ? (
                          <ArrowDownLeft className="w-4 h-4" />
                        ) : (
                          <ArrowUpRight className="w-4 h-4" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold y2p-text truncate">
                          {entry.purpose}
                        </p>
                        <p className="text-[11px] y2p-muted truncate">
                          {entry.actorName} · {formatRelativeDate(entry.createdAt)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`text-sm font-bold tabular-nums ${
                            isAdd ? 'text-[#10B981]' : 'y2p-text'
                          }`}
                        >
                          {isAdd ? '+' : '-'}
                          {formatMoney(entry.amount, currency)}
                        </p>
                        <p className="text-[11px] y2p-muted tabular-nums">
                          Bal {formatMoney(entry.balanceAfter, currency)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
              {members.map((m) => (
                <div key={m.uid} className="px-4 py-3.5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 font-bold text-xs flex items-center justify-center shrink-0">
                    {m.initials}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold y2p-text truncate">
                      {m.displayName}
                      {m.uid === userProfile.uid ? ' (You)' : ''}
                    </p>
                    <p className="text-[11px] y2p-muted capitalize">
                      {m.role} · Joined {formatRelativeDate(m.joinedAt)}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-xs font-bold text-[#10B981]">
                      +{formatMoney(m.contributedTotal, currency)}
                    </p>
                    <p className="text-[11px] y2p-muted">
                      Spent {formatMoney(m.spentTotal, currency)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Pocket Directory / Create / Join View */
        <div className="space-y-4 pb-4">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === 'create' ? 'list' : 'create'));
                setFormError(null);
              }}
              className={`min-h-[48px] px-3 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                mode === 'create'
                  ? 'bg-[#4F46E5] text-white'
                  : 'y2p-card y2p-card-interactive y2p-text'
              }`}
            >
              <Plus className="w-4 h-4" />
              Create Pocket
            </button>
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === 'join' ? 'list' : 'join'));
                setFormError(null);
              }}
              className={`min-h-[48px] px-3 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                mode === 'join'
                  ? 'bg-[#10B981] text-white'
                  : 'y2p-card y2p-card-interactive y2p-text'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              Join via Code
            </button>
          </div>

          {mode === 'create' && (
            <div className="y2p-card rounded-3xl p-4 space-y-3 animate-fade-in">
              <p className="text-sm font-bold y2p-text">New Community Pocket</p>
              <div>
                <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                  Pocket Name
                </label>
                <input
                  type="text"
                  maxLength={60}
                  placeholder="Roommates Fund, Weekend Trip…"
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    setFormError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={140}
                  placeholder="Shared groceries, utilities & travel"
                  value={newDescription}
                  onChange={(e) => {
                    setNewDescription(e.target.value);
                    setFormError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text"
                />
              </div>
              {formError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCreatePocket()}
                className="w-full min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold transition-colors"
              >
                {submitting ? 'Creating…' : 'Create Shared Wallet'}
              </button>
            </div>
          )}

          {mode === 'join' && (
            <div className="y2p-card rounded-3xl p-4 space-y-3 animate-fade-in">
              <p className="text-sm font-bold y2p-text">Join with Invite Code</p>
              <div>
                <label className="block text-xs font-semibold y2p-text-secondary mb-1">
                  Invite Code
                </label>
                <input
                  type="text"
                  maxLength={24}
                  placeholder="CPK-7F29A1"
                  value={inviteInput}
                  onChange={(e) => {
                    setInviteInput(e.target.value.toUpperCase());
                    setFormError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-mono uppercase y2p-text"
                />
              </div>
              {formError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {formError}
                </p>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleJoinPocket()}
                className="w-full min-h-[46px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold transition-colors"
              >
                {submitting ? 'Joining…' : 'Join Community Pocket'}
              </button>
            </div>
          )}

          {/* Existing Member Pockets */}
          {loadingPockets ? (
            <div className="y2p-card rounded-3xl p-6 text-center">
              <p className="text-xs y2p-muted">Loading your shared pockets…</p>
            </div>
          ) : pockets.length === 0 ? (
            <div className="y2p-card rounded-3xl p-6 text-center space-y-2">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-[#10B981] flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold y2p-text">No Community Pockets yet</p>
              <p className="text-xs y2p-muted leading-relaxed">
                Create a shared wallet for roommates, events, or group expenses, or join one
                using an invite code.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {pockets.map((pocket) => (
                <button
                  key={pocket.pocketId}
                  type="button"
                  onClick={() => {
                    setSelectedPocketId(pocket.pocketId);
                    setFormError(null);
                  }}
                  className="w-full y2p-card y2p-card-interactive rounded-3xl p-4 text-left flex items-center justify-between gap-3 active:scale-[0.99] transition-all"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold y2p-text truncate">{pocket.name}</p>
                    <p className="text-[11px] y2p-muted mt-0.5 truncate">
                      {pocket.memberUids.length}{' '}
                      {pocket.memberUids.length === 1 ? 'member' : 'members'} · Code{' '}
                      <span className="font-mono">{pocket.inviteCode}</span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-base font-extrabold y2p-text tabular-nums">
                      {formatMoney(pocket.balance, currency)}
                    </p>
                    <p className="text-[11px] text-[#10B981] font-semibold">Open wallet</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </SheetContainer>
  );
}
