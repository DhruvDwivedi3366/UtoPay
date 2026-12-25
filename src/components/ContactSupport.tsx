import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Mail,
  Phone,
  Send,
} from 'lucide-react';
import { HELP_TOPICS } from '../data/mockData';
import { generateReferenceId } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface ContactSupportProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

export function ContactSupport({
  isOpen,
  onClose,
  onNotify,
}: ContactSupportProps) {
  const [openTopicId, setOpenTopicId] = useState<string | null>(HELP_TOPICS[0].id);
  const [subject, setSubject] = useState('Wallet & Transfers');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<string | null>(null);

  const handleClose = () => {
    setError(null);
    setSubmittedTicket(null);
    onClose();
  };

  const handleSubmit = () => {
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address so we can reply.');
      return;
    }
    if (message.trim().length < 10) {
      setError('Describe your issue in at least 10 characters.');
      return;
    }
    const ticketId = generateReferenceId('SUP');
    setSubmittedTicket(ticketId);
    setError(null);
    setEmail('');
    setMessage('');
    onNotify(`Support request sent (${ticketId})`, 'success');
  };

  const handleQuickContact = (label: string) => {
    onNotify(label, 'info');
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={handleClose}
      title="Contact Us"
      subtitle="We’re here to help with your U2Pay Wallet"
      fullHeight
    >
      <div className="space-y-4 pb-4">
        {/* Direct Support Channels */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleQuickContact('Email: support@u2pay.app copied')}
            className="y2p-card y2p-card-interactive rounded-3xl p-4 active:scale-[0.98] transition-all text-left"
          >
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 special:bg-indigo-100/75 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center">
              <Mail className="w-5 h-5" />
            </div>
            <p className="mt-3 text-sm font-bold y2p-text">Email Us</p>
            <p className="text-[11px] y2p-muted mt-0.5 truncate">
              support@u2pay.app
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleQuickContact('Helpline: 1800-202-4090')}
            className="y2p-card y2p-card-interactive rounded-3xl p-4 active:scale-[0.98] transition-all text-left"
          >
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 special:bg-emerald-100/75 text-[#10B981] dark:text-emerald-300 flex items-center justify-center">
              <Phone className="w-5 h-5" />
            </div>
            <p className="mt-3 text-sm font-bold y2p-text">Call Support</p>
            <p className="text-[11px] y2p-muted mt-0.5 tabular-nums truncate">
              1800-202-4090
            </p>
          </button>
        </div>

        {/* Quick-Help Topics */}
        <section>
          <h3 className="text-xs font-semibold y2p-muted mb-2 px-1">
            Quick-Help Topics
          </h3>
          <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
            {HELP_TOPICS.map((topic) => {
              const expanded = openTopicId === topic.id;
              return (
                <div key={topic.id}>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenTopicId((prev) =>
                        prev === topic.id ? null : topic.id
                      )
                    }
                    className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/5 special:hover:bg-white/40 transition-colors"
                  >
                    <span className="text-sm font-semibold y2p-text">
                      {topic.title}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 y2p-muted shrink-0 transition-transform ${
                        expanded ? 'rotate-180 text-[#4F46E5] dark:text-indigo-300' : ''
                      }`}
                    />
                  </button>
                  {expanded && (
                    <p className="px-4 pb-3.5 text-xs leading-relaxed y2p-text-secondary">
                      {topic.answer}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* In-App Support Message Form */}
        <section>
          <h3 className="text-xs font-semibold y2p-muted mb-2 px-1">
            Send a Message
          </h3>
          {submittedTicket ? (
            <div className="y2p-card rounded-3xl p-6 border-emerald-200! dark:border-emerald-400/30! text-center animate-fade-in">
              <div className="mx-auto w-14 h-14 rounded-full bg-emerald-50 dark:bg-emerald-500/20 text-[#10B981] dark:text-emerald-300 flex items-center justify-center animate-receipt-bounce">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <p className="mt-3 text-base font-bold y2p-text">
                Message received
              </p>
              <p className="mt-1 text-xs y2p-muted leading-relaxed">
                Our support team will reply shortly. Reference ID:{' '}
                <strong className="y2p-text tabular-nums">
                  {submittedTicket}
                </strong>
              </p>
              <button
                type="button"
                onClick={() => setSubmittedTicket(null)}
                className="mt-4 min-h-[42px] px-5 rounded-xl bg-[#0B1120] dark:bg-[#4F46E5] text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-indigo-500 transition-colors"
              >
                Send another message
              </button>
            </div>
          ) : (
            <div className="y2p-card rounded-3xl p-4 space-y-3.5">
              <div>
                <label
                  htmlFor="support-topic"
                  className="block text-xs font-semibold y2p-text-secondary mb-1.5"
                >
                  Topic
                </label>
                <select
                  id="support-topic"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-medium y2p-text dark:[color-scheme:dark]"
                >
                  <option>Wallet & Transfers</option>
                  <option>Mobile Recharge</option>
                  <option>Utility Bills</option>
                  <option>Travel Bookings</option>
                  <option>Fee Payments</option>
                  <option>Account Help</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="support-email"
                  className="block text-xs font-semibold y2p-text-secondary mb-1.5"
                >
                  Your Email
                </label>
                <input
                  id="support-email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="support-msg"
                  className="block text-xs font-semibold y2p-text-secondary mb-1.5"
                >
                  How can we help?
                </label>
                <textarea
                  id="support-msg"
                  rows={3}
                  placeholder="Share any details or a receipt reference ID…"
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    setError(null);
                  }}
                  className="w-full px-3.5 py-3 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none"
                />
              </div>

              {error && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{error}</p>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                className="w-full min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all"
              >
                <Send className="w-4 h-4" />
                Submit Message
              </button>
            </div>
          )}
        </section>
      </div>
    </SheetContainer>
  );
}
