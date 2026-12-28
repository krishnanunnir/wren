import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import type { CandidateLane, Post, Reason, SignalType, WhyShown } from '../../shared/types.ts';
import { EyeOffIcon, SlidersIcon, SparklesIcon } from './Icons';

const POPUP_WIDTH = 320;
const VIEWPORT_MARGIN = 8;
const FLIP_SPACE = 340;

const LANE_LABELS: Record<CandidateLane, string> = {
  in_network: 'Following',
  two_hop: 'Friends liked',
  topic: 'Topic match',
  velocity: 'Breakout',
  exploration: 'Serendipity pick',
  recency: 'Fresh',
};

const ACTION =
  'flex h-[34px] w-full items-center gap-2 rounded-sm px-2 text-left font-sans text-sm font-medium ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

function ReasonRow({ reason, maxMagnitude }: { reason: Reason; maxMagnitude: number }) {
  const positive = reason.pct >= 0;
  const width = Math.min(100, (Math.abs(reason.pct) / maxMagnitude) * 100);

  return (
    <li>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium text-ink">{reason.label}</span>
        <span
          className={`shrink-0 font-semibold tabular-nums ${
            positive ? 'text-brand-ink' : 'text-danger-ink'
          }`}
        >
          {positive ? '+' : '-'}
          {Math.abs(reason.pct)}%
        </span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-sunken">
        <div
          className={`h-full rounded-full ${positive ? 'bg-brand' : 'bg-danger'}`}
          style={{ width: `${width}%` }}
        />
      </div>
      {reason.detail && <p className="mt-0.5 text-2xs text-ink-tertiary">{reason.detail}</p>}
    </li>
  );
}

interface WhyShownCardProps {
  why: WhyShown;
  onFeedback?: (type: SignalType) => void;
  onOpenLab?: (topic?: string) => void;
}

function WhyShownCard({ why, onFeedback, onOpenLab }: WhyShownCardProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; above: boolean } | null>(
    null,
  );

  const open = position !== null;

  const toggle = () => {
    if (open) {
      setPosition(null);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;

    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.left),
      window.innerWidth - POPUP_WIDTH - VIEWPORT_MARGIN,
    );
    const spaceBelow = window.innerHeight - rect.bottom;
    const above = spaceBelow < FLIP_SPACE && rect.top > spaceBelow;

    setPosition({
      top: above ? rect.top - VIEWPORT_MARGIN : rect.bottom + VIEWPORT_MARGIN,
      left,
      above,
    });
  };

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPosition(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-why-shown]')) return;
      setPosition(null);
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  const maxMagnitude = why.reasons.reduce((max, reason) => Math.max(max, Math.abs(reason.pct)), 1);

  const feedback = (type: SignalType) => (event: ReactMouseEvent) => {
    event.stopPropagation();
    setPosition(null);
    onFeedback?.(type);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-why-shown=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Why you're seeing this"
        title="Why you're seeing this"
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
        onPointerDown={(event) => event.stopPropagation()}
        className="inline-flex h-6 items-center gap-1 rounded-full border-0 bg-transparent px-1.5 text-2xs font-medium leading-none text-ink-tertiary transition-colors duration-150 hover:bg-brand-tint hover:text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <SparklesIcon size={14} />
      </button>

      {position &&
        createPortal(
          <div
            data-why-shown=""
            role="dialog"
            aria-label="Why you're seeing this"
            className="popover rounded-lg border border-hairline bg-canvas p-3.5 shadow-popover"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              transform: position.above ? 'translateY(-100%)' : undefined,
              width: POPUP_WIDTH,
              zIndex: 40,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-secondary">
                Why you&rsquo;re seeing this
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold ${
                  why.lane === 'exploration'
                    ? 'bg-quote-tint text-quote-ink'
                    : 'bg-brand-tint text-brand-ink'
                }`}
              >
                {LANE_LABELS[why.lane]}
              </span>
            </div>

            <div className="mt-2 flex items-baseline justify-between gap-2">
              <p className="min-w-0 text-base font-semibold text-ink">{why.headline}</p>
              <span
                className="shrink-0 font-mono text-xs text-ink-secondary"
                title={`Ranking score ${why.score.toFixed(1)}`}
              >
                {why.score.toFixed(1)}
              </span>
            </div>

            <ul className="mt-3 flex flex-col gap-2.5">
              {why.reasons.map((reason) => (
                <ReasonRow key={reason.key} reason={reason} maxMagnitude={maxMagnitude} />
              ))}
            </ul>

            <div className="mt-3 flex flex-col gap-0.5 border-t border-hairline pt-2.5">
              <button
                type="button"
                onClick={feedback('show_more_like_this')}
                className={`${ACTION} text-ink hover:bg-wash`}
              >
                <span className="text-brand">
                  <SparklesIcon size={16} />
                </span>
                Show more like this
              </button>
              <button
                type="button"
                onClick={feedback('not_interested')}
                className={`${ACTION} text-ink hover:bg-wash`}
              >
                <span className="text-ink-secondary">
                  <EyeOffIcon size={16} />
                </span>
                Not interested
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setPosition(null);
                  onOpenLab?.(why.topTopic);
                }}
                className={`${ACTION} mt-1 text-brand-ink hover:bg-brand-tint`}
              >
                <SlidersIcon size={16} />
                Open Algorithm Studio
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export interface WhyShownPopoverProps {
  post: Post;
  onFeedback?: (type: SignalType) => void;
  onOpenLab?: (topic?: string) => void;
}

/** Renders nothing when the ranking engine did not explain this post. */
export function WhyShownPopover({ post, onFeedback, onOpenLab }: WhyShownPopoverProps) {
  if (!post.whyShown) return null;
  return <WhyShownCard why={post.whyShown} onFeedback={onFeedback} onOpenLab={onOpenLab} />;
}
