import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  Smartphone,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { CurrencyConfig, ReceiptRecord } from '../types/wallet';
import { formatMoney, formatRelativeDate } from '../utils/format';
import { SheetContainer } from './SheetContainer';

export interface NativeAppNotification {
  id: string;
  title: string;
  body: string;
  amount: number;
  direction: 'credit' | 'debit' | 'info';
  timestamp: string;
  read: boolean;
  referenceId?: string;
}

interface NativeNotificationsCenterProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: NativeAppNotification[];
  currency: CurrencyConfig;
  onClearAll: () => void;
  onMarkAsRead: (id: string) => void;
  onSelectNotification?: (notif: NativeAppNotification) => void;
}

export function NativeNotificationsCenter({
  isOpen,
  onClose,
  notifications,
  currency,
  onClearAll,
  onMarkAsRead,
  onSelectNotification,
}: NativeNotificationsCenterProps) {
  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="Activity & Alerts"
      subtitle="In-app transaction push notifications"
      footer={
        notifications.length > 0 ? (
          <button
            type="button"
            onClick={onClearAll}
            className="w-full min-h-[48px] rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear All Alerts</span>
          </button>
        ) : null
      }
    >
      <div className="space-y-3 pb-6">
        {notifications.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-white/10 text-slate-400 dark:text-slate-500 flex items-center justify-center mx-auto">
              <Bell className="w-8 h-8" />
            </div>
            <p className="text-sm font-bold y2p-text">No alerts yet</p>
            <p className="text-xs y2p-muted max-w-[260px] mx-auto leading-relaxed">
              Native push notifications for all wallet credits, debits, and transfers will appear here in real time.
            </p>
          </div>
        ) : (
          notifications.map((n) => {
            const isCredit = n.direction === 'credit';
            return (
              <div
                key={n.id}
                onClick={() => {
                  onMarkAsRead(n.id);
                  onSelectNotification?.(n);
                }}
                className={`y2p-card rounded-2xl p-4 transition-all cursor-pointer ${
                  !n.read ? 'border-[#4F46E5]/50 dark:border-indigo-500/50 bg-indigo-50/30 dark:bg-indigo-500/10' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                      isCredit
                        ? 'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300'
                    }`}
                  >
                    {isCredit ? <ArrowDownLeft className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold y2p-text truncate">{n.title}</p>
                      <span className="text-[10px] y2p-muted shrink-0 tabular-nums">
                        {formatRelativeDate(n.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs y2p-muted mt-1 leading-relaxed">{n.body}</p>
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-100 dark:border-white/10">
                      <span
                        className={`text-sm font-extrabold tabular-nums ${
                          isCredit ? 'text-[#10B981] dark:text-emerald-400' : 'y2p-text'
                        }`}
                      >
                        {formatMoney(n.amount, currency, {
                          signed: true,
                          direction: n.direction,
                        })}
                      </span>
                      {!n.read && (
                        <span className="inline-block w-2 h-2 rounded-full bg-[#4F46E5] dark:bg-indigo-400" />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </SheetContainer>
  );
}
