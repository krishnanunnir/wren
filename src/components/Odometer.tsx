import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatCompact } from '../lib/format';

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** A page-load or tab-return jump snaps; a live like rolls. */
const SNAP_THRESHOLD = 99;
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Live `prefers-reduced-motion` flag. Shared by the motion-bearing primitives. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION_QUERY).matches,
  );

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    setReduced(query.matches);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return reduced;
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
 * Rolling counter (`.odo`): each digit is a 16px window over a vertical 0–9
 * track, so only the columns whose digit changed move. Separators never
 * animate, and digits are hidden from assistive tech in favour of the exact
 * grouped number.
 */
export function Odometer({ value, className }: OdometerProps) {
  const reduced = usePrefersReducedMotion();
  const previousRef = useRef<number | null>(null);
  const previous = previousRef.current;

  useEffect(() => {
    previousRef.current = value;
  }, [value]);

  const text = formatCompact(value);
  const previousText = previous === null ? text : formatCompact(previous);
  const snap =
    reduced ||
    previous === null ||
    previousText.length !== text.length ||
    Math.abs(value - previous) > SNAP_THRESHOLD;

  const chars = [...text];

  return (
    <span className={className === undefined ? 'odo' : `odo ${className}`}>
      <span className="odo-sr">{EXACT.format(value)}</span>
      <span className="odo-digits" aria-hidden="true">
        {chars.map((char, index) =>
          isDigit(char) ? (
            <span key={index} className="odo-d">
              <span
                className="odo-track"
                style={
                  {
                    '--d': Number(char),
                    transition: snap ? 'none' : undefined,
                  } as CSSProperties
                }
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
