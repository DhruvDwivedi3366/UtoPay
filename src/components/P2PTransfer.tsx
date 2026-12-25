import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Phone,
  Plus,
  SendHorizontal,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  resolvePhoneToUpiVpa,
  UPI_PHONE_HANDLE_OPTIONS,
} from '../lib/universalQrParser';
import {
  formatPhoneDisplay,
  lookupWalletByPhone,
  normalizePhoneNumber,
  toPhoneKey,
} from '../lib/walletQr';
import type {
  ContactPerson,
  CurrencyConfig,
  WalletDirectoryProfile,
} from '../types/wallet';
import type { TransactionAuthRequest } from '../lib/deviceAuth';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';
import { UpiAppPickerSheet } from './UpiAppPickerSheet';

interface P2PTransferProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  currentUid: string;
  currentUserPhone?: string;
  authToken?: string;
  contacts: ContactPerson[];
  onSaveContact: (entry: {
    name: string;
    handle: string;
    phone?: string;
    recipientUid?: string;
    source: 'synced' | 'recent';
  }) => Promise<void>;
  onUpdateMyPhone?: (phone: string) => Promise<boolean>;
  onSendTransfer: (payload: {
    recipientUid: string;
    recipientName: string;
    recipientHandle: string;
    recipientPhone?: string;
    amount: number;
    note: string;
  }) => Promise<boolean>;
  onSendUpiFromWallet: (payload: {
    recipientName: string;
    recipientVpa: string;
    recipientPhone: string;
    amount: number;
    note: string;
  }) => Promise<boolean>;
  onAuthorizeTransfer?: (req: TransactionAuthRequest) => Promise<boolean>;
}

interface ContactPickerNavigator extends Navigator {
  contacts?: {
    select: (
      properties: Array<'name' | 'tel'>,
      options?: { multiple?: boolean }
    ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
  };
}

interface ExternalUpiRecipient {
  payeeName: string;
  phoneE164: string;
  displayPhone: string;
  nationalNumber: string;
  vpa: string;
}

interface ActiveUpiPickerTarget {
  payeeName: string;
  payeeVpa: string;
  amount: number;
  note?: string;
  transactionRef: string;
  phoneE164: string;
}

function extractPspSuffix(handle?: string): string | null {
  if (!handle) return null;
  const trimmed = handle.trim().toLowerCase();
  if (trimmed.endsWith('.u2pay')) return null;
  const atIndex = trimmed.indexOf('@');
  if (atIndex === -1) return null;
  const suffix = trimmed.slice(atIndex);
  return /^@[a-z]{2,32}$/.test(suffix) ? suffix : null;
}

export function P2PTransfer({
  isOpen,
  onClose,
  balance,
  currency,
  currentUid,
  currentUserPhone,
  authToken,
  contacts,
  onSaveContact,
  onUpdateMyPhone,
  onSendTransfer,
  onSendUpiFromWallet,
  onAuthorizeTransfer,
}: P2PTransferProps) {
  const [selectedContact, setSelectedContact] = useState<ContactPerson | null>(null);
  const [resolvedProfile, setResolvedProfile] = useState<WalletDirectoryProfile | null>(null);
  const [externalUpiRecipient, setExternalUpiRecipient] =
    useState<ExternalUpiRecipient | null>(null);
  const [upiSuffix, setUpiSuffix] = useState<string>('@upi');
  const [phoneInput, setPhoneInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncingDevice, setSyncingDevice] = useState(false);
  const [showAddContact, setShowAddContact] = useState(false);
  const [newNameInput, setNewNameInput] = useState('');
  const [newPhoneInput, setNewPhoneInput] = useState('');
  const [addingContact, setAddingContact] = useState(false);
  const [showLinkOwnPhone, setShowLinkOwnPhone] = useState(false);
  const [ownPhoneInput, setOwnPhoneInput] = useState('');
  const [savingOwnPhone, setSavingOwnPhone] = useState(false);
  const [activeUpiPicker, setActiveUpiPicker] =
    useState<ActiveUpiPickerTarget | null>(null);

  const supportsDevicePicker =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as ContactPickerNavigator).contacts?.select);

  const parsedAmount = Number(amountInput);
  const currentUserPhoneKey = currentUserPhone ? toPhoneKey(currentUserPhone) : '';

  const liveParsedPhone = phoneInput.trim() ? normalizePhoneNumber(phoneInput) : null;
  const liveUpiTarget = liveParsedPhone?.valid
    ? resolvePhoneToUpiVpa(liveParsedPhone.e164, upiSuffix, {
        payeeName:
          resolvedProfile?.displayName ||
          externalUpiRecipient?.payeeName ||
          selectedContact?.name ||
          liveParsedPhone.displayPhone,
        amount:
          !Number.isNaN(parsedAmount) && parsedAmount > 0 ? parsedAmount : undefined,
        note: note.trim() || undefined,
      })
    : null;

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setLookingUp(false);
    setSubmitting(false);
  }, [isOpen]);

  const resetAndClose = () => {
    setSelectedContact(null);
    setResolvedProfile(null);
    setExternalUpiRecipient(null);
    setUpiSuffix('@upi');
    setPhoneInput('');
    setAmountInput('');
    setNote('');
    setError(null);
    setLookingUp(false);
    setSubmitting(false);
    setShowAddContact(false);
    setNewNameInput('');
    setNewPhoneInput('');
    setShowLinkOwnPhone(false);
    setOwnPhoneInput('');
    setActiveUpiPicker(null);
    onClose();
  };

  const launchUpiPickerForPhone = async (params: {
    rawPhone: string;
    payeeName?: string;
    amount: number;
    noteText?: string;
    suffix?: string;
  }): Promise<boolean> => {
    const resolved = resolvePhoneToUpiVpa(
      params.rawPhone,
      params.suffix || upiSuffix,
      {
        payeeName: params.payeeName,
        amount: params.amount,
        note: params.noteText,
      }
    );
    if (!resolved) {
      setError(
        'External UPI mobile transfers require a 10-digit Indian phone number, or a recipient registered on U2Pay.'
      );
      return false;
    }

    const displayName = (
      params.payeeName?.trim() ||
      `Mobile ${resolved.nationalNumber.slice(-4)}`
    ).slice(0, 80);

    if (onAuthorizeTransfer) {
      const authorized = await onAuthorizeTransfer({
        title: `Pay ${displayName}`,
        subtitle: resolved.vpa,
        amount: Math.round(params.amount * 100) / 100,
        currency,
        category: 'transfer',
      });
      if (!authorized) return false;
    }

    const txRef = `U2P${Date.now().toString(36).toUpperCase()}`;

    void onSaveContact({
      name: displayName,
      handle: resolved.vpa,
      phone: resolved.e164,
      source: 'recent',
    }).catch(() => {});

    setActiveUpiPicker({
      payeeName: displayName,
      payeeVpa: resolved.vpa,
      amount: Math.round(params.amount * 100) / 100,
      note: params.noteText?.trim() || undefined,
      transactionRef: txRef,
      phoneE164: resolved.e164,
    });
    return true;
  };

  const resolvePhoneDestination = async (
    rawPhone: string,
    preferredName?: string,
    preferredSuffix?: string
  ): Promise<{
    u2payProfile: WalletDirectoryProfile | null;
    upiRecipient: ExternalUpiRecipient | null;
  }> => {
    const parsedPhone = normalizePhoneNumber(rawPhone);
    if (!parsedPhone.valid) {
      setResolvedProfile(null);
      setExternalUpiRecipient(null);
      setError(parsedPhone.error || 'Enter a valid phone number.');
      return { u2payProfile: null, upiRecipient: null };
    }

    const isSelfPhone =
      Boolean(currentUserPhoneKey) && parsedPhone.phoneKey === currentUserPhoneKey;

    const found = !isSelfPhone
      ? await lookupWalletByPhone(parsedPhone.e164, authToken).catch(() => null)
      : null;

    if (found && found.uid !== currentUid) {
      const profile: WalletDirectoryProfile = {
        ...found,
        phone: found.phone || parsedPhone.e164,
      };
      return { u2payProfile: profile, upiRecipient: null };
    }

    const upiTarget = resolvePhoneToUpiVpa(
      parsedPhone.e164,
      preferredSuffix || upiSuffix
    );
    if (upiTarget) {
      const ext: ExternalUpiRecipient = {
        payeeName:
          preferredName?.trim() ||
          (isSelfPhone ? 'My UPI Number' : parsedPhone.displayPhone),
        phoneE164: upiTarget.e164,
        displayPhone: upiTarget.displayPhone,
        nationalNumber: upiTarget.nationalNumber,
        vpa: upiTarget.vpa,
      };
      return { u2payProfile: null, upiRecipient: ext };
    }

    setError(
      isSelfPhone
        ? 'You cannot send money to your own U2Pay wallet.'
        : 'No U2Pay wallet found. External UPI mobile transfers require a 10-digit Indian phone number.'
    );
    return { u2payProfile: null, upiRecipient: null };
  };

  const handleSelectContact = async (contact: ContactPerson) => {
    setSelectedContact(contact);
    setError(null);

    const savedSuffix = extractPspSuffix(contact.handle);
    if (savedSuffix) {
      setUpiSuffix(savedSuffix);
    }

    if (contact.phone) {
      setPhoneInput(formatPhoneDisplay(contact.phone));
    } else {
      setPhoneInput('');
    }

    if (contact.recipientUid && contact.recipientUid !== currentUid) {
      setExternalUpiRecipient(null);
      setResolvedProfile({
        uid: contact.recipientUid,
        handle: contact.handle,
        handleKey: contact.id,
        displayName: contact.name,
        initials: contact.initials,
        phone: contact.phone || undefined,
      });
      return;
    }

    setResolvedProfile(null);
    setExternalUpiRecipient(null);
    if (contact.phone) {
      setLookingUp(true);
      try {
        const result = await resolvePhoneDestination(
          contact.phone,
          contact.name,
          savedSuffix || upiSuffix
        );
        if (result.u2payProfile) {
          setResolvedProfile(result.u2payProfile);
        } else if (result.upiRecipient) {
          setExternalUpiRecipient(result.upiRecipient);
        }
      } catch {
        setError('Unable to verify recipient phone number. Please try again.');
      } finally {
        setLookingUp(false);
      }
    } else {
      setError(
        'This contact does not have a phone number saved. Enter their phone number below.'
      );
    }
  };

  const handleSyncDeviceContacts = async () => {
    const nav = navigator as ContactPickerNavigator;
    if (!nav.contacts?.select) return;
    setSyncingDevice(true);
    setError(null);
    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
      for (const item of picked) {
        const name = item.name?.[0]?.trim();
        const rawTel = item.tel?.[0] || '';
        const parsedPhone = normalizePhoneNumber(rawTel);
        if (!name || !parsedPhone.valid) continue;
        const found = await lookupWalletByPhone(parsedPhone.e164, authToken).catch(
          () => null
        );
        const upiFallback = resolvePhoneToUpiVpa(parsedPhone.e164, '@upi');
        await onSaveContact({
          name: (found?.displayName || name).slice(0, 80),
          handle:
            found?.handle ||
            upiFallback?.vpa ||
            `@${parsedPhone.nationalNumber}.u2pay`,
          phone: parsedPhone.e164,
          recipientUid: found?.uid,
          source: 'synced',
        });
      }
    } catch {
      // User cancelled picker or permission denied
    } finally {
      setSyncingDevice(false);
    }
  };

  const handleAddContactByPhone = async () => {
    const parsedPhone = normalizePhoneNumber(newPhoneInput);
    if (!parsedPhone.valid) {
      setError(parsedPhone.error || 'Enter a valid recipient phone number to save.');
      return;
    }
    if (currentUserPhoneKey && parsedPhone.phoneKey === currentUserPhoneKey) {
      setError('You cannot add your own phone number as a contact.');
      return;
    }

    setAddingContact(true);
    setError(null);
    try {
      const found = await lookupWalletByPhone(parsedPhone.e164, authToken).catch(
        () => null
      );
      if (found && found.uid !== currentUid) {
        await onSaveContact({
          name: newNameInput.trim().slice(0, 80) || found.displayName,
          handle: found.handle,
          phone: found.phone || parsedPhone.e164,
          recipientUid: found.uid,
          source: 'synced',
        });
        setNewNameInput('');
        setNewPhoneInput('');
        setShowAddContact(false);
        return;
      }

      const upiTarget = resolvePhoneToUpiVpa(parsedPhone.e164, '@upi');
      if (!upiTarget) {
        setError(
          'No U2Pay account found. External UPI contacts require a 10-digit Indian phone number.'
        );
        return;
      }

      await onSaveContact({
        name:
          newNameInput.trim().slice(0, 80) ||
          `Mobile ${parsedPhone.nationalNumber.slice(-4)}`,
        handle: upiTarget.vpa,
        phone: upiTarget.e164,
        source: 'synced',
      });
      setNewNameInput('');
      setNewPhoneInput('');
      setShowAddContact(false);
    } catch {
      setError('Could not save this contact right now.');
    } finally {
      setAddingContact(false);
    }
  };

  const handleVerifyPhone = async () => {
    const parsedPhone = normalizePhoneNumber(phoneInput);
    if (!parsedPhone.valid) {
      setResolvedProfile(null);
      setExternalUpiRecipient(null);
      setError(parsedPhone.error || 'Enter a valid recipient phone number.');
      return;
    }

    setLookingUp(true);
    setError(null);
    try {
      const result = await resolvePhoneDestination(
        parsedPhone.e164,
        selectedContact?.name
      );
      setResolvedProfile(result.u2payProfile);
      setExternalUpiRecipient(result.upiRecipient);
      if (result.u2payProfile || result.upiRecipient) {
        setPhoneInput(parsedPhone.displayPhone);
      }
    } catch {
      setError('Unable to verify recipient phone number. Please try again.');
    } finally {
      setLookingUp(false);
    }
  };

  const handleLinkOwnPhone = async () => {
    if (!onUpdateMyPhone || savingOwnPhone) return;
    const parsed = normalizePhoneNumber(ownPhoneInput);
    if (!parsed.valid) {
      setError(parsed.error || 'Enter a valid phone number.');
      return;
    }
    setSavingOwnPhone(true);
    setError(null);
    const ok = await onUpdateMyPhone(parsed.e164);
    setSavingOwnPhone(false);
    if (ok) {
      setShowLinkOwnPhone(false);
      setOwnPhoneInput('');
    }
  };

  const executeUpiFromWallet = async (params: {
    rawPhone: string;
    payeeName?: string;
    amount: number;
    noteText?: string;
    suffix?: string;
  }): Promise<boolean> => {
    const resolved = resolvePhoneToUpiVpa(
      params.rawPhone,
      params.suffix || upiSuffix,
      {
        payeeName: params.payeeName,
        amount: params.amount,
        note: params.noteText,
      }
    );
    if (!resolved) {
      setError(
        'UPI mobile transfers require a 10-digit Indian phone number, or a recipient registered on U2Pay.'
      );
      return false;
    }

    const roundedAmount = Math.round(params.amount * 100) / 100;
    if (roundedAmount > balance) {
      setError(
        `Insufficient U2Pay wallet balance. Available: ${formatMoney(balance, currency)}.`
      );
      return false;
    }

    const displayName = (
      params.payeeName?.trim() ||
      `Mobile ${resolved.nationalNumber.slice(-4)}`
    ).slice(0, 80);

    const ok = await onSendUpiFromWallet({
      recipientName: displayName,
      recipientVpa: resolved.vpa,
      recipientPhone: resolved.e164,
      amount: roundedAmount,
      note: (params.noteText || '').trim(),
    });
    if (ok) {
      resetAndClose();
    }
    return ok;
  };

  const handlePayViaUpi = async () => {
    if (submitting) return;
    const trimmedPhone = phoneInput.trim();
    const targetPhone =
      trimmedPhone ||
      resolvedProfile?.phone ||
      externalUpiRecipient?.phoneE164 ||
      selectedContact?.phone ||
      '';

    if (!targetPhone) {
      setError('Enter a recipient phone number to pay via UPI.');
      return;
    }

    const parsedPhone = normalizePhoneNumber(targetPhone);
    if (!parsedPhone.valid) {
      setError(parsedPhone.error || 'Enter a valid phone number.');
      return;
    }

    if (!amountInput.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }

    if (parsedAmount > balance) {
      setError(
        `Insufficient U2Pay wallet balance. Available: ${formatMoney(balance, currency)}.`
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await executeUpiFromWallet({
        rawPhone: parsedPhone.e164,
        payeeName:
          resolvedProfile?.displayName ||
          externalUpiRecipient?.payeeName ||
          selectedContact?.name ||
          parsedPhone.displayPhone,
        amount: parsedAmount,
        noteText: note.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Transfer failed. Your wallet balance was unchanged.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;

    const trimmedPhone = phoneInput.trim();
    const parsedPhone = trimmedPhone ? normalizePhoneNumber(trimmedPhone) : null;

    if (
      !trimmedPhone &&
      !resolvedProfile &&
      !externalUpiRecipient &&
      !selectedContact?.recipientUid
    ) {
      setError('Choose a contact or enter any recipient phone number.');
      return;
    }

    if (trimmedPhone && parsedPhone && !parsedPhone.valid) {
      setError(parsedPhone.error || 'Enter a valid recipient phone number.');
      return;
    }

    if (!amountInput.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }

    if (parsedAmount > balance) {
      setError(
        `Insufficient U2Pay wallet balance. Available: ${formatMoney(balance, currency)}.`
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (!resolvedProfile && externalUpiRecipient) {
        await executeUpiFromWallet({
          rawPhone: externalUpiRecipient.phoneE164,
          payeeName: externalUpiRecipient.payeeName,
          amount: parsedAmount,
          noteText: note.trim(),
        });
        return;
      }

      let target: WalletDirectoryProfile | null = resolvedProfile;

      if (!target && selectedContact?.recipientUid && selectedContact.recipientUid !== currentUid) {
        target = {
          uid: selectedContact.recipientUid,
          handle: selectedContact.handle,
          handleKey: selectedContact.id,
          displayName: selectedContact.name,
          initials: selectedContact.initials,
          phone: selectedContact.phone || undefined,
        };
      }

      if (!target && parsedPhone?.valid) {
        const result = await resolvePhoneDestination(
          parsedPhone.e164,
          selectedContact?.name
        );
        if (result.u2payProfile) {
          target = result.u2payProfile;
          setResolvedProfile(result.u2payProfile);
        } else if (result.upiRecipient) {
          setExternalUpiRecipient(result.upiRecipient);
          await executeUpiFromWallet({
            rawPhone: result.upiRecipient.phoneE164,
            payeeName: result.upiRecipient.payeeName,
            amount: parsedAmount,
            noteText: note.trim(),
          });
          return;
        } else {
          return;
        }
      }

      if (!target) {
        setError('Enter a valid recipient phone number.');
        return;
      }

      if (target.uid === currentUid) {
        setError('You cannot send money to your own U2Pay wallet.');
        return;
      }

      if (parsedAmount > balance) {
        setError(
          `Insufficient U2Pay wallet balance. Available: ${formatMoney(balance, currency)}.`
        );
        return;
      }

      const ok = await onSendTransfer({
        recipientUid: target.uid,
        recipientName: target.displayName,
        recipientHandle: target.handle,
        recipientPhone:
          target.phone || (parsedPhone?.valid ? parsedPhone.e164 : undefined),
        amount: Math.round(parsedAmount * 100) / 100,
        note: note.trim(),
      });
      if (ok) {
        resetAndClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Transfer failed. Your wallet balance was unchanged.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const formattedCtaAmount =
    parsedAmount > 0 && !Number.isNaN(parsedAmount)
      ? formatMoney(parsedAmount, currency, {
          decimals: parsedAmount % 1 === 0 ? 0 : 2,
        })
      : '';

  const isExternalUpiMode =
    !resolvedProfile && (Boolean(externalUpiRecipient) || Boolean(liveUpiTarget));

  return (
    <>
      <SheetContainer
        isOpen={isOpen}
        onClose={resetAndClose}
        title="Send Money"
        subtitle="Instant transfer to any phone number from your U2Pay Wallet"
        footer={
          <div className="space-y-2">
            {error && (
              <div className="text-center space-y-1">
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {error}
                </p>
                {error.includes('Insufficient U2Pay wallet balance') &&
                  liveUpiTarget &&
                  parsedAmount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void launchUpiPickerForPhone({
                          rawPhone: liveUpiTarget.e164,
                          payeeName:
                            resolvedProfile?.displayName ||
                            externalUpiRecipient?.payeeName ||
                            selectedContact?.name ||
                            liveUpiTarget.displayPhone,
                          amount: parsedAmount,
                          noteText: note.trim(),
                        })
                      }
                      className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline cursor-pointer"
                    >
                      Pay via external UPI app instead
                    </button>
                  )}
              </div>
            )}
            <div className="flex items-center gap-2">
              {resolvedProfile && liveUpiTarget && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePayViaUpi()}
                  className="min-h-[48px] px-4 rounded-2xl y2p-soft border text-xs font-semibold y2p-text hover:opacity-85 disabled:opacity-60 inline-flex items-center justify-center gap-1.5 shrink-0 transition-opacity cursor-pointer"
                >
                  <span>Pay via UPI</span>
                </button>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit()}
                className="flex-1 min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 disabled:opacity-60 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending from wallet…</span>
                  </>
                ) : isExternalUpiMode ? (
                  <>
                    <SendHorizontal className="w-4 h-4" />
                    <span>
                      Pay {formattedCtaAmount || 'Now'} via UPI
                    </span>
                  </>
                ) : (
                  <>
                    <SendHorizontal className="w-4 h-4" />
                    <span>
                      Send {formattedCtaAmount || 'Now'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        }
      >
        {/* Synced & Recent Contacts */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="text-xs font-semibold y2p-text-secondary">
              Synced &amp; Recent Contacts
            </p>
            <div className="flex items-center gap-1.5">
              {supportsDevicePicker && (
                <button
                  type="button"
                  disabled={syncingDevice}
                  onClick={() => void handleSyncDeviceContacts()}
                  className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300 inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  {syncingDevice ? 'Syncing…' : 'Sync'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowAddContact((v) => !v);
                  setError(null);
                }}
                className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300 inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </div>

          {showAddContact && (
            <div className="mb-3 p-3 rounded-2xl y2p-soft border space-y-2 animate-fade-in">
              <input
                type="text"
                maxLength={60}
                placeholder="Contact name (optional)"
                value={newNameInput}
                onChange={(e) => {
                  setNewNameInput(e.target.value);
                  setError(null);
                }}
                className="w-full min-h-[38px] px-3 rounded-xl y2p-input outline-none text-xs font-medium y2p-text placeholder:text-slate-400"
              />
              <div className="flex items-center gap-2">
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="Enter phone number (+91…)"
                  value={newPhoneInput}
                  onChange={(e) => {
                    setNewPhoneInput(e.target.value);
                    setError(null);
                  }}
                  className="flex-1 min-h-[40px] px-3 rounded-xl y2p-input outline-none text-xs font-semibold y2p-text placeholder:text-slate-400 tabular-nums"
                />
                <button
                  type="button"
                  disabled={addingContact}
                  onClick={() => void handleAddContactByPhone()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {addingContact ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      Save
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {contacts.length === 0 ? (
            <div className="y2p-card rounded-2xl p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl y2p-soft border flex items-center justify-center y2p-muted shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold y2p-text">
                  No synced or recent contacts yet
                </p>
                <p className="text-[11px] y2p-muted mt-0.5 leading-snug">
                  Enter any mobile number below to pay via U2Pay Wallet or any UPI app.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
              {contacts.map((contact) => {
                const active =
                  selectedContact?.id === contact.id ||
                  (Boolean(resolvedProfile?.uid) &&
                    resolvedProfile?.uid === contact.recipientUid);
                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => void handleSelectContact(contact)}
                    className="flex flex-col items-center gap-1.5 shrink-0 w-[68px] group active:scale-95 transition-transform cursor-pointer"
                  >
                    <div
                      className={`w-13 h-13 rounded-2xl flex items-center justify-center font-bold text-sm transition-all ${contact.avatarBg} ${contact.avatarText} ${
                        active
                          ? 'ring-2 ring-[#4F46E5] ring-offset-2 ring-offset-[#F7F8FA] dark:ring-offset-[#070A12] special:ring-offset-[#EAEFFF]'
                          : 'group-hover:opacity-90'
                      }`}
                    >
                      {contact.initials}
                    </div>
                    <span
                      className={`text-[11px] font-medium truncate w-full text-center ${
                        active
                          ? 'text-[#4F46E5] dark:text-indigo-300 font-semibold'
                          : 'y2p-text-secondary'
                      }`}
                    >
                      {contact.name.startsWith('+')
                        ? `•${contact.name.replace(/\D/g, '').slice(-4)}`
                        : contact.name.startsWith('Mobile ')
                          ? `•${contact.name.slice(-4)}`
                          : contact.name.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Recipient Phone Number Input */}
        <div className="mt-4 y2p-card rounded-3xl p-4 space-y-4">
          <div>
            <label
              htmlFor="p2p-recipient"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Recipient Phone Number
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2.5 px-3.5 min-h-[48px] rounded-2xl y2p-input transition-colors">
                <Phone className="w-4 h-4 y2p-muted shrink-0" />
                <input
                  id="p2p-recipient"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="Enter 10-digit mobile or +91…"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    setSelectedContact(null);
                    setResolvedProfile(null);
                    setExternalUpiRecipient(null);
                    setError(null);
                  }}
                  className="flex-1 bg-transparent outline-none text-sm font-semibold y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal tabular-nums min-w-0"
                />
              </div>
              <button
                type="button"
                disabled={lookingUp || !phoneInput.trim()}
                onClick={() => void handleVerifyPhone()}
                className="min-h-[48px] px-3.5 rounded-2xl y2p-soft border text-xs font-semibold y2p-text hover:opacity-85 disabled:opacity-50 shrink-0 transition-opacity cursor-pointer"
              >
                {lookingUp ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Check'}
              </button>
            </div>

            {resolvedProfile && (
              <div className="mt-2.5 px-3 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 special:bg-emerald-100/70 flex items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200 animate-fade-in">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  <span className="font-semibold truncate">
                    {resolvedProfile.displayName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="opacity-80 shrink-0">U2Pay Wallet</span>
                </div>
                <span className="text-[11px] opacity-80 truncate tabular-nums">
                  {resolvedProfile.phone
                    ? formatPhoneDisplay(resolvedProfile.phone)
                    : 'Verified'}
                </span>
              </div>
            )}

            {!resolvedProfile && liveUpiTarget && (
              <div className="mt-2.5 px-3 py-2.5 rounded-xl y2p-soft border flex items-center justify-between gap-2.5 text-xs animate-fade-in">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold y2p-text truncate">
                    <span className="truncate">
                      {externalUpiRecipient?.payeeName ||
                        selectedContact?.name ||
                        liveUpiTarget.displayPhone}
                    </span>
                    <span aria-hidden="true" className="y2p-muted">
                      ·
                    </span>
                    <span className="text-[11px] font-medium y2p-muted shrink-0">
                      UPI · U2Pay Wallet
                    </span>
                  </div>
                  <p className="text-[11px] y2p-muted font-mono truncate mt-0.5">
                    {liveUpiTarget.vpa}
                  </p>
                </div>
                <select
                  aria-label="UPI handle suffix"
                  value={upiSuffix}
                  onChange={(e) => {
                    const nextSuffix = e.target.value;
                    setUpiSuffix(nextSuffix);
                    if (externalUpiRecipient) {
                      setExternalUpiRecipient({
                        ...externalUpiRecipient,
                        vpa: `${externalUpiRecipient.nationalNumber}${nextSuffix}`,
                      });
                    }
                  }}
                  className="min-h-[38px] px-2.5 rounded-xl y2p-card border text-[11px] font-semibold y2p-text outline-none shrink-0 cursor-pointer"
                >
                  {UPI_PHONE_HANDLE_OPTIONS.map((opt) => (
                    <option key={opt.suffix} value={opt.suffix}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Amount Input */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="p2p-amount"
                className="text-xs font-semibold y2p-text-secondary"
              >
                Amount
              </label>
              <span className="text-[11px] y2p-muted tabular-nums">
                Available:{' '}
                <strong className="y2p-text">
                  {formatMoney(balance, currency)}
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-2 px-3.5 min-h-[54px] rounded-2xl y2p-input transition-colors">
              <span className="text-xl font-bold y2p-muted select-none">
                {currency.symbol}
              </span>
              <input
                id="p2p-amount"
                type="number"
                inputMode="decimal"
                min="1"
                step="any"
                placeholder="0"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError(null);
                }}
                className="flex-1 bg-transparent outline-none text-2xl font-extrabold y2p-text placeholder:text-slate-300 dark:placeholder:text-slate-600 tabular-nums w-full"
              />
            </div>
          </div>

          {/* Optional Note */}
          <div>
            <label
              htmlFor="p2p-note"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Short Note (Optional)
            </label>
            <input
              id="p2p-note"
              type="text"
              maxLength={40}
              placeholder="Dinner split, rent, gift…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors"
            />
          </div>
        </div>

        {/* Optional inline control if caller hasn't linked their own phone number yet */}
        {!currentUserPhone && onUpdateMyPhone && (
          <div className="mt-3 px-1">
            {!showLinkOwnPhone ? (
              <button
                type="button"
                onClick={() => {
                  setShowLinkOwnPhone(true);
                  setError(null);
                }}
                className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline cursor-pointer"
              >
                Link your own phone number to receive transfers
              </button>
            ) : (
              <div className="p-3 rounded-2xl y2p-soft border flex items-center gap-2 animate-fade-in">
                <input
                  type="tel"
                  inputMode="tel"
                  placeholder="Your 10-digit mobile or +91…"
                  value={ownPhoneInput}
                  onChange={(e) => {
                    setOwnPhoneInput(e.target.value);
                    setError(null);
                  }}
                  className="flex-1 min-h-[40px] px-3 rounded-xl y2p-input outline-none text-xs font-semibold y2p-text placeholder:text-slate-400 tabular-nums"
                />
                <button
                  type="button"
                  disabled={savingOwnPhone}
                  onClick={() => void handleLinkOwnPhone()}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {savingOwnPhone ? 'Saving…' : 'Save'}
                </button>
              </div>
            )}
          </div>
        )}
      </SheetContainer>

      {activeUpiPicker && (
        <UpiAppPickerSheet
          isOpen={Boolean(activeUpiPicker)}
          onClose={() => setActiveUpiPicker(null)}
          payeeName={activeUpiPicker.payeeName}
          payeeVpa={activeUpiPicker.payeeVpa}
          amount={activeUpiPicker.amount}
          currencyCode="INR"
          note={activeUpiPicker.note}
          transactionRef={activeUpiPicker.transactionRef}
        />
      )}
    </>
  );
}
