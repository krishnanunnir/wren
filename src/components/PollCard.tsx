import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Id, Poll } from '../../shared/types.ts';
import { CheckIcon } from './Icons';
import { Odometer, usePrefersReducedMotion } from './Odometer';

const VOTE_OPTION =
  'poll__option border border-hairline-strong bg-canvas hover:border-brand hover:bg-brand-tint ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';

function barStyle(percentage: number, index: number): CSSProperties {
  const ratio = Math.min(1, Math.max(0, percentage / 100));
  return { '--p': ratio, '--i': index } as CSSProperties;
}

function formatEndsIn(endsAt: number, ended: boolean): string {
  if (ended) return 'Final results';

  const remainingMs = endsAt - Date.now();
  if (remainingMs <= 0) return 'Final results';

  const minutes = Math.round(remainingMs / 60_000);
  if (minutes < 60) return `Ends in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Ends in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;

  const days = Math.round(hours / 24);
  return `Ends in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export interface PollCardProps {
  poll: Poll;
  onVote?: (optionId: Id) => void;
}

export function PollCard({ poll, onVote }: PollCardProps) {
  const reduced = usePrefersReducedMotion();
  const [pendingChoice, setPendingChoice] = useState<Id | null>(null);
  const [settled, setSettled] = useState(false);

  const myOptionId = poll.myOptionId ?? pendingChoice;
  const revealed = myOptionId !== null || poll.ended;

  useEffect(() => {
    if (!revealed) {
      setSettled(false);
      return;
    }
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [revealed]);

  const vote = (optionId: Id) => {
    if (revealed) return;
    setPendingChoice(optionId);
    onVote?.(optionId);
  };

  const leader = poll.options.reduce<(typeof poll.options)[number] | null>(
    (best, option) => (best === null || option.percentage > best.percentage ? option : best),
    null,
  );

  const percent = (value: number) => Math.round(value);
  const summary = poll.options
    .map((option) => `${option.label} ${percent(option.percentage)} percent`)
    .join(', ');

  return (
    <div className="poll" data-revealed={revealed && settled ? 'true' : 'false'}>
      {revealed ? (
        <ul className="m-0 list-none p-0">
          {poll.options.map((option, index) => {
            const mine = option.id === myOptionId;
            const leading = leader !== null && option.id === leader.id;

            return (
              <li
                key={option.id}
                className="poll__option cursor-default"
                data-leading={leading ? 'true' : 'false'}
              >
                <span
                  className={mine || leading ? 'poll__bar' : 'poll__bar bg-poll-track'}
                  aria-hidden="true"
                  style={{ ...barStyle(option.percentage, index), transition: reduced ? 'none' : undefined }}
                />
                <span className="poll__label flex min-w-0 items-center gap-1.5">
                  {mine && (
                    <span className="shrink-0 text-brand">
                      <CheckIcon size={16} />
                    </span>
                  )}
                  <span className="break-words">{option.label}</span>
                </span>
                <span className="poll__pct shrink-0 pl-2 font-bold text-ink">
                  {percent(option.percentage)}%
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div role="radiogroup" aria-label="Poll options">
          {poll.options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={false}
              className={VOTE_OPTION}
              onClick={(event) => {
                event.stopPropagation();
                vote(option.id);
              }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <span className="poll__label break-words">{option.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="poll__meta flex items-center gap-1">
        <Odometer value={poll.totalVotes} />
        <span>
          {poll.totalVotes === 1 ? 'vote' : 'votes'} · {formatEndsIn(poll.endsAt, poll.ended)}
        </span>
      </div>

      <p className="sr-only" aria-live="polite">
        {revealed ? `Poll results: ${summary}` : ''}
      </p>
    </div>
  );
}
