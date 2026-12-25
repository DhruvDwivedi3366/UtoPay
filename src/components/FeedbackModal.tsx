import { useState } from 'react';
import { CheckCircle2, Star } from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { SheetContainer } from './SheetContainer';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  ownerUid: string;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

const RATING_LABELS: Record<number, string> = {
  1: 'Needs improvement',
  2: 'Fair',
  3: 'Good',
  4: 'Very good',
  5: 'Excellent',
};

export function FeedbackModal({
  isOpen,
  onClose,
  ownerUid,
  onNotify,
}: FeedbackModalProps) {
  const [rating, setRating] = useState<number>(0);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeStars = hoveredRating || rating;

  const handleClose = () => {
    setError(null);
    setSubmitted(false);
    setHoveredRating(0);
    onClose();
  };

  const handleSubmit = async () => {
    if (rating < 1 || rating > 5) {
      setError('Please select a rating from 1 to 5 stars.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const feedbackId = `fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanComment = comment.trim().slice(0, 500);

    try {
      const payload: Record<string, unknown> = {
        feedbackId,
        ownerId: ownerUid,
        rating,
        createdAt: serverTimestamp(),
      };
      if (cleanComment) {
        payload.comment = cleanComment;
      }

      await setDoc(doc(db, 'users', ownerUid, 'feedback', feedbackId), payload);
      setSubmitted(true);
      setComment('');
      onNotify(`Thanks for your ${rating}-star feedback!`, 'success');
    } catch {
      setError('Could not submit feedback right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={handleClose}
      title="Feedback"
      subtitle="Help us improve your U2Pay Wallet experience"
    >
      {submitted ? (
        <div className="y2p-card rounded-3xl p-6 text-center space-y-3 animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-emerald-50 dark:bg-emerald-500/20 text-[#10B981] flex items-center justify-center animate-receipt-bounce">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <p className="text-base font-bold y2p-text">Thank you for your feedback</p>
          <p className="text-xs y2p-muted">
            You rated U2Pay {rating} out of 5 stars.
          </p>
          <button
            type="button"
            onClick={handleClose}
            className="w-full min-h-[46px] rounded-2xl bg-[#0B1120] dark:bg-[#4F46E5] text-white text-xs font-bold transition-colors"
          >
            Close
          </button>
        </div>
      ) : (
        <div className="space-y-4 pb-2">
          {/* Interactive 1 to 5 Star Rating */}
          <div className="y2p-card rounded-3xl p-5 text-center space-y-3">
            <p className="text-xs font-semibold y2p-text-secondary">
              Tap a star to rate (1 to 5)
            </p>
            <div
              role="radiogroup"
              aria-label="Star rating"
              className="flex items-center justify-center gap-2"
            >
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= activeStars;
                return (
                  <button
                    key={star}
                    type="button"
                    role="radio"
                    aria-checked={rating === star}
                    aria-label={`${star} ${star === 1 ? 'star' : 'stars'}`}
                    onMouseEnter={() => setHoveredRating(star)}
                    onMouseLeave={() => setHoveredRating(0)}
                    onClick={() => {
                      setRating(star);
                      setError(null);
                    }}
                    className="min-h-[48px] min-w-[48px] rounded-2xl flex items-center justify-center hover:bg-amber-50 dark:hover:bg-amber-500/15 active:scale-90 transition-all"
                  >
                    <Star
                      className={`w-7 h-7 transition-colors ${
                        filled
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-slate-300 dark:text-slate-600'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <p className="text-xs font-bold y2p-text min-h-[18px]">
              {activeStars ? `${activeStars} / 5 · ${RATING_LABELS[activeStars]}` : 'Select a rating'}
            </p>
          </div>

          {/* Optional Comment Field */}
          <div className="y2p-card rounded-3xl p-4 space-y-2">
            <label
              htmlFor="feedback-comment"
              className="block text-xs font-semibold y2p-text-secondary"
            >
              Comments (optional)
            </label>
            <textarea
              id="feedback-comment"
              rows={3}
              maxLength={500}
              placeholder="Tell us what you liked or what we can improve…"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              className="w-full px-3.5 py-3 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none"
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400 px-1">
              {error}
            </p>
          )}

          {/* Close & Submit Buttons */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[48px] px-5 rounded-2xl y2p-soft border text-sm font-semibold y2p-text hover:opacity-90 transition-opacity"
            >
              Close
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="flex-1 min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-bold transition-colors"
            >
              {submitting ? 'Submitting…' : 'Submit Feedback'}
            </button>
          </div>
        </div>
      )}
    </SheetContainer>
  );
}
