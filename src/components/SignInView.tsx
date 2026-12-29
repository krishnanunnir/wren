import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiRequestError } from '../lib/api';
import { WrenMark } from './Icons';

export interface SignInViewProps {
  googleEnabled: boolean;
  authError: string | null;
  nextPath?: string;
  onAuthSuccess?: () => void;
}

type AuthMode = 'signin' | 'signup';

type HandleCheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; handle: string }
  | { status: 'unavailable'; reason: string };

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  token_exchange_failed: 'Could not complete sign-in with Google. Please try again.',
  userinfo_failed: 'Could not fetch your Google profile. Please try again.',
  google_not_configured: 'Google Sign-In is not configured on this server yet.',
  oauth_failed: 'Something went wrong signing in with Google. Please try again.',
};

const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

function cleanHandle(raw: string): string {
  return raw.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
}

function GoogleMark() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.14-4.06 1.14-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

export function SignInView({
  googleEnabled,
  authError,
  nextPath = '/home',
  onAuthSuccess,
}: SignInViewProps) {
  const [mode, setMode] = useState<AuthMode>(() => {
    if (typeof window === 'undefined') return 'signin';
    const params = new URLSearchParams(window.location.search);
    return window.location.hash === '#signup' || params.get('mode') === 'signup'
      ? 'signup'
      : 'signin';
  });

  const [identifier, setIdentifier] = useState('');
  const [signinPassword, setSigninPassword] = useState('');

  const [email, setEmail] = useState('');
  const [handle, setHandle] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [handleCheck, setHandleCheck] = useState<HandleCheckState>({ status: 'idle' });
  const reqSeq = useRef(0);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'signup') return;
    const seq = ++reqSeq.current;
    const cleaned = handle.trim();
    if (!cleaned) {
      setHandleCheck({ status: 'idle' });
      return;
    }
    if (cleaned.length < 3) {
      setHandleCheck({ status: 'unavailable', reason: 'Must be at least 3 characters.' });
      return;
    }
    if (!HANDLE_RE.test(cleaned)) {
      setHandleCheck({
        status: 'unavailable',
        reason: 'Use only lowercase letters, numbers, and underscores.',
      });
      return;
    }

    setHandleCheck({ status: 'checking' });
    const timer = window.setTimeout(() => {
      void api
        .checkHandle(cleaned)
        .then((res) => {
          if (reqSeq.current !== seq) return;
          if (res.available) {
            setHandleCheck({ status: 'available', handle: res.normalized });
          } else {
            setHandleCheck({
              status: 'unavailable',
              reason: res.reason ?? 'Username is not available.',
            });
          }
        })
        .catch(() => {
          if (reqSeq.current !== seq) return;
          setHandleCheck({ status: 'idle' });
        });
    }, 220);

    return () => window.clearTimeout(timer);
  }, [handle, mode]);

  const loginHref = `/api/auth/google?next=${encodeURIComponent(nextPath)}`;
  const oauthErrorText = authError
    ? (ERROR_MESSAGES[authError] ?? `Sign-in failed (${authError}).`)
    : null;
  const errorText = formError ?? oauthErrorText;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setFormError(null);
  };

  const handleSignIn = async (event: FormEvent) => {
    event.preventDefault();
    const id = identifier.trim();
    if (!id || !signinPassword) {
      setFormError('Enter your email or username and password.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.login({ identifier: id, password: signinPassword });
      if (onAuthSuccess) onAuthSuccess();
      else window.location.assign(nextPath);
    } catch (error) {
      setFormError(
        error instanceof ApiRequestError
          ? error.message
          : 'Could not sign in right now. Please try again.',
      );
      setSubmitting(false);
    }
  };

  const handleSignUp = async (event: FormEvent) => {
    event.preventDefault();
    const cleanEmail = email.trim();
    const cleanUser = handle.trim();
    if (!cleanEmail || !cleanUser || !signupPassword) {
      setFormError('Email, username, and password are required.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await api.signup({
        email: cleanEmail,
        handle: cleanUser,
        displayName: displayName.trim() || undefined,
        password: signupPassword,
      });
      if (onAuthSuccess) onAuthSuccess();
      else window.location.assign(nextPath);
    } catch (error) {
      setFormError(
        error instanceof ApiRequestError
          ? error.message
          : 'Could not create your account right now. Please try again.',
      );
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-desk px-5 py-9">
      <div className="field-card w-full max-w-[430px] px-[30px] py-7">
        <div className="flex items-center gap-2.5">
          <span
            className="grid size-[34px] place-items-center rounded-[9px] text-white"
            style={{ background: 'linear-gradient(160deg, #117C66 0%, #0B5949 100%)' }}
          >
            <WrenMark size={19} />
          </span>
          <span className="font-display text-[22px] font-extrabold tracking-[-0.035em] text-ink">
            Wren
          </span>
        </div>

        <h1 className="mt-5 font-display text-[24px] font-bold leading-[1.18] tracking-[-0.03em] text-ink">
          {mode === 'signup' ? 'Create your Wren account' : 'Sign in to Wren'}
        </h1>
        <p className="mt-1.5 text-[14.5px] leading-[1.5] text-ink-secondary">
          Post, reply, follow people, and get a real-time feed ranked around what you actually read.
        </p>

        <div
          role="tablist"
          aria-label="Authentication mode"
          className="mt-5 grid grid-cols-2 gap-1 rounded-[11px] border border-hairline bg-desk p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => switchMode('signin')}
            className={`h-[34px] rounded-[8px] text-[13.5px] font-semibold transition-all ${
              mode === 'signin'
                ? 'bg-canvas text-ink shadow-[0_1px_2px_rgb(20_23_24/0.06),0_0_0_1px_rgb(20_23_24/0.04)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => switchMode('signup')}
            className={`h-[34px] rounded-[8px] text-[13.5px] font-semibold transition-all ${
              mode === 'signup'
                ? 'bg-canvas text-ink shadow-[0_1px_2px_rgb(20_23_24/0.06),0_0_0_1px_rgb(20_23_24/0.04)]'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Create account
          </button>
        </div>

        {errorText && (
          <div
            role="alert"
            className="mt-4 rounded-[11px] border border-[var(--color-danger)]/25 bg-[var(--color-danger-tint)] px-3.5 py-2.5 text-[13px] leading-5 text-[var(--color-danger-ink)]"
          >
            {errorText}
          </div>
        )}

        {googleEnabled && (
          <>
            <div className="mt-4.5">
              <a
                href={loginHref}
                className="flex h-11 w-full items-center justify-center gap-2.5 rounded-[10px] border border-hairline-strong bg-canvas px-4 text-[14.5px] font-semibold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.04)] transition-colors hover:border-brand-ring hover:bg-wash active:scale-[0.99]"
              >
                <GoogleMark />
                <span>Continue with Google</span>
              </a>
            </div>
            <div className="my-4 flex items-center gap-2.5 text-[12px] text-ink-tertiary">
              <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
              <span>or with email</span>
              <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
            </div>
          </>
        )}

        {mode === 'signin' ? (
          <form onSubmit={(e) => void handleSignIn(e)} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="wren-si-id" className="block text-[13px] font-semibold text-ink">
                Email or username
              </label>
              <input
                id="wren-si-id"
                name="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="you@example.com or @handle"
                required
                className="mt-1.5 h-[42px] w-full rounded-[10px] border border-hairline-strong bg-canvas px-3 text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
              />
            </div>

            <div>
              <label htmlFor="wren-si-pw" className="block text-[13px] font-semibold text-ink">
                Password
              </label>
              <input
                id="wren-si-pw"
                name="password"
                type="password"
                autoComplete="current-password"
                value={signinPassword}
                onChange={(e) => setSigninPassword(e.target.value)}
                placeholder="Your password"
                required
                className="mt-1.5 h-[42px] w-full rounded-[10px] border border-hairline-strong bg-canvas px-3 text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex h-11 w-full items-center justify-center rounded-[10px] bg-brand-solid px-5 font-display text-[14.5px] font-bold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSignUp(e)} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="wren-su-email" className="block text-[13px] font-semibold text-ink">
                Email
              </label>
              <input
                id="wren-su-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="mt-1.5 h-[42px] w-full rounded-[10px] border border-hairline-strong bg-canvas px-3 text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
              />
            </div>

            <div>
              <label htmlFor="wren-su-handle" className="block text-[13px] font-semibold text-ink">
                Username
              </label>
              <div className="mt-1.5 flex h-[42px] items-center rounded-[10px] border border-hairline-strong bg-canvas px-3 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-tint">
                <span className="select-none text-[14.5px] text-ink-tertiary">@</span>
                <input
                  id="wren-su-handle"
                  name="handle"
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  maxLength={20}
                  value={handle}
                  onChange={(e) => setHandle(cleanHandle(e.target.value))}
                  placeholder="yourname"
                  required
                  className="ml-1 h-full w-full bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary"
                />
              </div>
              <div className="mt-1 min-h-[16px] text-[12px]">
                {handleCheck.status === 'idle' && (
                  <span className="text-ink-tertiary">
                    3–20 lowercase letters, numbers, or underscores
                  </span>
                )}
                {handleCheck.status === 'checking' && (
                  <span className="text-ink-tertiary">Checking availability…</span>
                )}
                {handleCheck.status === 'available' && (
                  <span className="font-semibold text-brand">@{handleCheck.handle} is available</span>
                )}
                {handleCheck.status === 'unavailable' && (
                  <span className="font-semibold text-danger-ink">{handleCheck.reason}</span>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="wren-su-name" className="block text-[13px] font-semibold text-ink">
                Display name <span className="font-normal text-ink-tertiary">(optional)</span>
              </label>
              <input
                id="wren-su-name"
                name="displayName"
                type="text"
                autoComplete="name"
                maxLength={50}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How people see you"
                className="mt-1.5 h-[42px] w-full rounded-[10px] border border-hairline-strong bg-canvas px-3 text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
              />
            </div>

            <div>
              <label htmlFor="wren-su-pw" className="block text-[13px] font-semibold text-ink">
                Password
              </label>
              <input
                id="wren-su-pw"
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                value={signupPassword}
                onChange={(e) => setSignupPassword(e.target.value)}
                placeholder="At least 8 characters"
                required
                className="mt-1.5 h-[42px] w-full rounded-[10px] border border-hairline-strong bg-canvas px-3 text-[14.5px] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || handleCheck.status === 'unavailable'}
              className="mt-1 flex h-11 w-full items-center justify-center rounded-[10px] bg-brand-solid px-5 font-display text-[14.5px] font-bold text-white transition-colors hover:bg-brand-solid-hover disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? 'Creating account…' : 'Create account'}
            </button>
          </form>
        )}

        <p className="mt-4.5 text-[12px] leading-5 text-ink-secondary">
          You can customize your handle and profile any time.{' '}
          <a href="/privacy" className="font-semibold text-brand-ink hover:underline">
            Privacy Policy
          </a>
        </p>
      </div>
    </main>
  );
}
