import { WrenMark } from './Icons';

export interface SignInViewProps {
  googleEnabled: boolean;
  authError: string | null;
  nextPath?: string;
}

const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  token_exchange_failed: 'Could not complete sign-in with Google. Please try again.',
  userinfo_failed: 'Could not fetch your Google profile. Please try again.',
  google_not_configured: 'Google Sign-In is not configured on this server yet.',
  oauth_failed: 'Something went wrong signing in with Google. Please try again.',
};

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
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

export function SignInView({ googleEnabled, authError, nextPath = '/home' }: SignInViewProps) {
  const loginHref = `/api/auth/google?next=${encodeURIComponent(nextPath)}`;
  const errorText = authError ? (ERROR_MESSAGES[authError] ?? `Sign-in failed (${authError}).`) : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-desk px-6 py-12">
      <div className="field-card w-full max-w-[420px] p-8">
        <div className="flex items-center gap-2.5">
          <span
            className="grid size-9 place-items-center rounded-[10px] text-white"
            style={{ background: 'linear-gradient(160deg, #117C66 0%, #0B5949 100%)' }}
          >
            <WrenMark size={20} />
          </span>
          <span className="font-display text-[24px] font-extrabold tracking-[-0.035em] text-ink">
            Wren
          </span>
        </div>

        <h1 className="mt-6 font-display text-[26px] font-bold leading-[1.18] tracking-[-0.03em] text-ink">
          Sign in to join the feed
        </h1>
        <p className="mt-2 text-[15px] leading-6 text-ink-secondary">
          Post, reply, follow people, and get a real-time feed ranked around what you actually read.
        </p>

        {errorText && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-[var(--color-danger)]/25 bg-[var(--color-danger-tint)] px-3.5 py-2.5 text-[13px] leading-5 text-[var(--color-danger-ink)]"
          >
            {errorText}
          </div>
        )}

        <div className="mt-6">
          {googleEnabled ? (
            <a
              href={loginHref}
              className="flex h-12 w-full items-center justify-center gap-3 rounded-[11px] border border-hairline-strong bg-canvas px-5 text-[15px] font-semibold text-ink shadow-[0_1px_2px_rgb(20_23_24/0.04)] transition-colors hover:border-brand-ring hover:bg-wash active:scale-[0.99]"
            >
              <GoogleMark />
              <span>Continue with Google</span>
            </a>
          ) : (
            <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-sunken)] px-4 py-3 text-[13px] leading-5 text-[var(--color-ink-secondary)]">
              Google Sign-In is not configured yet. Set <code className="font-mono">GOOGLE_CLIENT_ID</code> and{' '}
              <code className="font-mono">GOOGLE_CLIENT_SECRET</code> in the server environment to enable sign-in.
            </div>
          )}
        </div>

        <p className="mt-5 text-[12px] leading-5 text-[var(--color-ink-secondary)]">
          Your Google name and photo create your Wren profile. You can customize your handle and bio any time.{' '}
          <a href="/privacy" className="font-medium text-[var(--color-brand-ink)] hover:underline">
            Privacy Policy
          </a>
        </p>
      </div>
    </main>
  );
}
