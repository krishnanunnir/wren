import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { formatCompact } from '../lib/format';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** A page-load or tab-return jump snaps; a live like rolls. */
const SNAP_THRESHOLD = 99;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

// One shared MediaQueryList subscription for the whole app instead of 100+ listeners per page.
let sharedMql: MediaQueryList | null = null;
function getMql(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  sharedMql ??= window.matchMedia(REDUCED_MOTION_QUERY);
  return sharedMql;
}

function subscribeReducedMotion(callback: () => void): () => void {
  const mql = getMql();
  if (!mql) return () => {};
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getReducedMotionSnapshot(): boolean {
  return getMql()?.matches ?? false;
}

/** Live `prefers-reduced-motion` flag. Shared by the motion-bearing primitives. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotionSnapshot, () => false);
}

const EXACT = new Intl.NumberFormat('en-US');

function isDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}

export interface OdometerProps {
  value: number;
  className?: string;
}

/**
 * Rolling counter (`.odo`): renders as a single lightweight text span at rest
 * (eliminating thousands of hidden 0–9 digit DOM nodes on initial paint) and
 * expands rolling digit tracks only during live value transitions.
 */
export function Odometer({ value, className }: OdometerProps) {
  const reduced = usePrefersReducedMotion();
  const previousRef = useRef<number>(value);
  const [rolling, setRolling] = useState(false);

  const text = formatCompact(value);
  const previous = previousRef.current;
  const previousText = formatCompact(previous);
  const shouldRoll =
    !reduced &&
    previous !== value &&
    previousText.length === text.length &&
    Math.abs(value - previous) <= SNAP_THRESHOLD;

  useEffect(() => {
    if (previousRef.current === value) return;
    if (shouldRoll) {
      setRolling(true);
      const timer = window.setTimeout(() => {
        previousRef.current = value;
        setRolling(false);
      }, 380);
      return () => window.clearTimeout(timer);
    }
    previousRef.current = value;
    setRolling(false);
  }, [shouldRoll, value]);

  const showTracks = rolling || shouldRoll;
  const cls = className === undefined ? 'odo' : `odo ${className}`;

  if (!showTracks) {
    return (
      <span
        className={cls}
        aria-label={EXACT.format(value)}
        style={{ lineHeight: 'var(--odo-h)' }}
      >
        {text}
      </span>
    );
  }

  return (
    <span className={cls}>
      <span className="odo-sr">{EXACT.format(value)}</span>
      <span className="odo-digits" aria-hidden="true">
        {[...text].map((char, index) =>
          isDigit(char) ? (
            <span key={index} className="odo-d">
              <span
                className="odo-track"
                style={{ '--d': Number(char) } as CSSProperties}
              >
                {DIGITS.map((digit) => (
                  <span key={digit}>{digit}</span>
                ))}
              </span>
            </span>
          ) : (
            <span
              key={index}
              style={{ height: 'var(--odo-h)', lineHeight: 'var(--odo-h)' }}
            >
              {char}
            </span>
          ),
        )}
      </span>
    </span>
  );
}
