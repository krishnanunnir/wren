import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { User } from '../../shared/types';
import { api, ApiRequestError } from '../lib/api';
import { Avatar } from './Avatar';
import { WrenMark } from './Icons';

export interface OnboardingViewProps {
  user: User;
  onComplete: (user: User) => void;
  onSignOut: () => void;
}

type CheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; handle: string }
  | { status: 'unavailable'; reason: string };

const LOCAL_RE = /^[a-z0-9_]{3,20}$/;

function cleanInput(raw: string): string {
  return raw.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
}

export function OnboardingView({ user, onComplete, onSignOut }: OnboardingViewProps) {
  const [handle, setHandle] = useState(() => cleanInput(user.handle));
  const [displayName, setDisplayName] = useState(() => user.displayName);
  const [bio, setBio] = useState(() => user.bio ?? '');
  const [check, setCheck] = useState<CheckState>({ status: 'idle' });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const reqSeq = useRef(0);

  useEffect(() => {
    const cleaned = handle.trim();
    if (!cleaned) {
      setCheck({ status: 'unavailable', reason: 'Choose a username.' });
      return;
    }
    if (cleaned.length < 3) {
      setCheck({ status: 'unavailable', reason: 'Must be at least 3 characters.' });
      return;
    }
    if (!LOCAL_RE.test(cleaned)) {
      setCheck({ status: 'unavailable', reason: 'Use only lowercase letters, numbers, and underscores.' });
      return;
    }

    const seq = ++reqSeq.current;
    setCheck({ status: 'checking' });
    const timer = window.setTimeout(() => {
      void api
        .checkHandle(cleaned)
        .then((res) => {
          if (reqSeq.current !== seq) return;
          if (res.available) {
            setCheck({ status: 'available', handle: res.normalized });
          } else {
            setCheck({ status: 'unavailable', reason: res.reason ?? 'Username is not available.' });
          }
        })
        .catch(() => {
          if (reqSeq.current !== seq) return;
          setCheck({ status: 'idle' });
        });
    }, 220);

    return () => window.clearTimeout(timer);
  }, [handle]);

  const canSubmit =
    !submitting &&
    displayName.trim().length >= 1 &&
    LOCAL_RE.test(handle.trim()) &&
    check.status !== 'unavailable' &&
    check.status !== 'checking';

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const updated = await api.completeOnboarding({
        handle: handle.trim(),
        displayName: displayName.trim(),
        bio: bio.trim(),
      });
      onComplete(updated);
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setSubmitError(error.message);
      } else {
        setSubmitError('Could not save your username. Please try again.');
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-desk px-6 py-12">
      <div className="field-card w-full max-w-[440px] p-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className="grid size-8 place-items-center rounded-[9px] text-white"
              style={{ background: 'linear-gradient(160deg, #117C66 0%, #0B5949 100%)' }}
            >
              <WrenMark size={18} />
            </span>
            <span className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-ink">
              Wren
            </span>
          </div>
          <Avatar
            seed={handle || user.handle}
            color={user.avatarColor}
            avatarUrl={user.avatarUrl}
            displayName={displayName || user.displayName}
            size={40}
          />
        </div>

        <h1 className="mt-6 font-display text-[26px] font-bold leading-[1.15] tracking-[-0.03em] text-[var(--color-ink)]">
          Choose your username
        </h1>
        <p className="mt-1.5 text-[14px] leading-5 text-[var(--color-ink-secondary)]">
          Pick the @handle people will see on your posts and profile. You can change it later.
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          <div>
            <label htmlFor="wren-handle" className="block text-[13px] font-semibold text-[var(--color-ink)]">
              Username
            </label>
            <div className="mt-1.5 flex h-11 items-center rounded-xl border border-[var(--color-hairline-strong)] bg-white px-3.5 focus-within:border-[var(--color-brand)] focus-within:ring-2 focus-within:ring-[var(--color-brand-tint)]">
              <span className="select-none text-[15px] font-medium text-[var(--color-ink-tertiary)]">@</span>
              <input
                id="wren-handle"
                type="text"
                autoFocus
                autoComplete="username"
                spellCheck={false}
                value={handle}
                onChange={(e) => setHandle(cleanInput(e.target.value))}
                placeholder="yourname"
                maxLength={20}
                className="ml-1 h-full w-full bg-transparent text-[15px] text-[var(--color-ink)] outline-none placeholder:text-[var(--color-ink-tertiary)]"
              />
            </div>
            <div className="mt-1.5 min-h-[18px] text-[12px]">
              {check.status === 'checking' && (
                <span className="text-[var(--color-ink-tertiary)]">Checking availability…</span>
              )}
              {check.status === 'available' && (
                <span className="font-medium text-emerald-700">@{check.handle} is available</span>
              )}
              {check.status === 'unavailable' && (
                <span className="font-medium text-red-600">{check.reason}</span>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="wren-display-name" className="block text-[13px] font-semibold text-[var(--color-ink)]">
              Display name
            </label>
            <input
              id="wren-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={50}
              required
              className="mt-1.5 h-11 w-full rounded-xl border border-[var(--color-hairline-strong)] bg-white px-3.5 text-[15px] text-[var(--color-ink)] outline-none focus:border-[var(--color-brand)] focus:ring-2 focus:ring-[var(--color-brand-tint)]"
            />
          </div>

          <div>
            <label htmlFor="wren-bio" className="block text-[13px] font-semibold text-[var(--color-ink)]">
              Bio <span className="font-normal text-[var(--color-ink-tertiary)]">(optional)</span>
            </label>
            <input
              id="wren-bio"
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={200}
              placeholder="A short line about you"
              className="mt-1.5 h-11 w-full rounded-xl border border-[var(--color-hairline-strong)] bg-white px-3.5 text-[15px] text-[var(--color-ink)] outline-none placeholder:text-[var(--color-ink-tertiary)] focus:border-[var(--color-brand)] focus:ring-2 focus:ring-[var(--color-brand-tint)]"
            />
          </div>

          {submitError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] leading-5 text-red-700"
            >
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex h-11 w-full items-center justify-center rounded-[10px] bg-brand-solid px-5 font-display text-[15px] font-bold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Creating your profile…' : 'Continue to Wren'}
          </button>
        </form>

        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={onSignOut}
            className="text-[13px] font-medium text-[var(--color-ink-secondary)] hover:text-[var(--color-ink)] hover:underline"
          >
            Use a different Google account
          </button>
        </div>
      </div>
    </div>
  );
}
