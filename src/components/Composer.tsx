import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from 'react';
import type { CreatePostRequest, MediaItem, Post, User } from '../../shared/types';
import { TOPIC_LIST } from '../../shared/topics';
import { api } from '../lib/api';
import { Avatar } from './Avatar';
import {
  CloseIcon,
  CodeIcon,
  ImageIcon,
  PlusIcon,
  PollIcon,
  TrashIcon,
  VerifiedBadge,
} from './Icons';

const LIMIT = 280;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;
const MAX_OPTION_LENGTH = 25;
const MAX_CODE_LENGTH = 4000;

const DURATIONS = [
  { hours: 6, label: '6h' },
  { hours: 24, label: '24h' },
  { hours: 72, label: '3d' },
];

const LANGUAGES = [
  'typescript',
  'javascript',
  'python',
  'rust',
  'sql',
  'bash',
  'json',
  'css',
  'html',
  'go',
];

const CHART_LABELS: Record<MediaItem['kind'], string> = {
  chart_line: 'Line chart',
  chart_bar: 'Bar chart',
  metric_card: 'Metric card',
  diagram_arch: 'Diagram',
  ui_compare: 'Comparison',
  editorial_art: 'Illustration',
};

const CHART_PRESETS: { id: string; label: string; description: string; media: MediaItem }[] = [
  {
    id: 'line',
    label: 'Trend line',
    description: 'Eight points, one direction',
    media: {
      kind: 'chart_line',
      seed: 'composer-line',
      aspect: 1.65,
      alt: 'Line chart rising steadily across eight weeks',
      title: 'Weekly active users',
      subtitle: 'Last 8 weeks',
      data: {
        labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'],
        values: [12, 18, 22, 27, 31, 38, 44, 52],
        unit: 'k',
      },
    },
  },
  {
    id: 'bar',
    label: 'Bar comparison',
    description: 'Two series, side by side',
    media: {
      kind: 'chart_bar',
      seed: 'composer-bar',
      aspect: 1.65,
      alt: 'Bar chart comparing this quarter with the last',
      title: 'Median latency by region',
      subtitle: 'This quarter vs last',
      data: {
        labels: ['us-east', 'us-west', 'eu-west', 'ap-south'],
        values: [42, 38, 51, 74],
        secondaryValues: [58, 49, 63, 91],
        unit: 'ms',
      },
    },
  },
  {
    id: 'metric',
    label: 'Metric card',
    description: 'One number that lands',
    media: {
      kind: 'metric_card',
      seed: 'composer-metric',
      aspect: 1.9,
      alt: 'Metric card showing p95 latency down 34 percent',
      title: 'p95 latency',
      subtitle: 'Since the cache rewrite',
      data: { values: [34], unit: '%', caption: 'faster at p95' },
    },
  },
];

const CJK =
  /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/;

/** Full-width characters cost two, everything else one. */
function measure(text: string): number {
  let count = 0;
  for (const char of text) count += CJK.test(char) ? 2 : 1;
  return count;
}

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

interface Segment {
  key: string;
  text: string;
}

let segmentSeq = 0;

function newSegment(): Segment {
  segmentSeq += 1;
  return { key: `segment-${segmentSeq}`, text: '' };
}

interface CodeDraft {
  language: string;
  filename: string;
  code: string;
}

interface PollDraft {
  options: string[];
  hours: number;
}

export interface ComposerProps {
  currentUser: User;
  mode?: 'inline' | 'modal';
  replyTo?: Post | null;
  quotePost?: Post | null;
  hideEmbeddedReply?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  /** Receives the created post when the composer posts through `api.createPost`. */
  onSubmitted?: (post: Post) => void;
  /** Lets a parent own the request; the composer only validates and resets. */
  onSubmit?: (request: CreatePostRequest) => Promise<void> | void;
  onCancel?: () => void;
}

export function Composer({
  currentUser,
  mode = 'inline',
  replyTo = null,
  quotePost = null,
  hideEmbeddedReply = false,
  placeholder = "What's happening?",
  autoFocus = false,
  onSubmitted,
  onSubmit,
  onCancel,
}: ComposerProps) {
  const [segments, setSegments] = useState<Segment[]>(() => [newSegment()]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [focused, setFocused] = useState(autoFocus);
  const [poll, setPoll] = useState<PollDraft | null>(null);
  const [pollTouched, setPollTouched] = useState(false);
  const [code, setCode] = useState<CodeDraft | null>(null);
  const [chart, setChart] = useState<MediaItem | null>(null);
  const [visualsOpen, setVisualsOpen] = useState(false);
  const [topics, setTopics] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const embedded = (hideEmbeddedReply ? null : replyTo) ?? quotePost;

  const segmentRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  const focusNext = useRef<number | null>(null);

  const safeIndex = Math.min(activeIndex, segments.length - 1);
  const activeText = segments[safeIndex]?.text ?? '';
  const used = measure(activeText);
  const remaining = LIMIT - used;

  const hashtagTopics = useMemo(() => {
    const text = segments.map((segment) => segment.text).join(' ');
    const tags = new Set<string>();
    for (const match of text.matchAll(/#([\p{L}\p{N}_]{1,30})/gu)) {
      tags.add(match[1].toLowerCase());
    }
    const found: string[] = [];
    for (const topic of TOPIC_LIST) {
      const hit =
        tags.has(topic.slug) || topic.hashtags.some((tag) => tags.has(tag.toLowerCase()));
      if (hit) found.push(topic.slug);
    }
    return found;
  }, [segments]);

  const requestTopics = useMemo(
    () => [...new Set([...topics, ...hashtagTopics])],
    [topics, hashtagTopics],
  );

  const pollError = useMemo(() => {
    if (!poll) return null;
    const filled = poll.options.map((option) => option.trim()).filter(Boolean);
    if (filled.length < MIN_OPTIONS) return 'Add at least 2 options';
    const unique = new Set(filled.map((option) => option.toLowerCase()));
    if (unique.size !== filled.length) return 'Each option has to be different';
    return null;
  }, [poll]);

  const hasBody = segments.some((segment) => segment.text.trim().length > 0);
  const overflowing = segments.some((segment) => measure(segment.text) > LIMIT);
  const hasAttachment = chart !== null || (code !== null && code.code.trim().length > 0);
  const canSubmit =
    !submitting && (hasBody || hasAttachment || quotePost !== null) && !overflowing && pollError === null;
  const expanded =
    mode === 'modal' ||
    focused ||
    segments.length > 1 ||
    hasBody ||
    hasAttachment ||
    poll !== null ||
    topics.length > 0;

  useEffect(() => {
    if (focusNext.current === null) return;
    const node = segmentRefs.current[focusNext.current];
    focusNext.current = null;
    node?.focus();
  }, [segments.length]);

  const updateSegment = (index: number, text: string): void => {
    setSegments((prev) =>
      prev.map((segment, position) => (position === index ? { ...segment, text } : segment)),
    );
  };

  const addSegment = (): void => {
    setSegments((prev) => {
      focusNext.current = prev.length;
      return [...prev, newSegment()];
    });
  };

  const removeSegment = (index: number): void => {
    setSegments((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
    setActiveIndex((prev) => (prev >= index ? Math.max(0, prev - 1) : prev));
  };

  const toggleTopic = (slug: string): void => {
    setTopics((prev) =>
      prev.includes(slug) ? prev.filter((topic) => topic !== slug) : [...prev, slug],
    );
  };

  const resetDraft = (): void => {
    setSegments([newSegment()]);
    setActiveIndex(0);
    setPoll(null);
    setPollTouched(false);
    setCode(null);
    setChart(null);
    setTopics([]);
    setVisualsOpen(false);
    setError(null);
  };

  const submit = async (): Promise<void> => {
    if (poll && pollError) setPollTouched(true);
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);

    const threadParts = segments
      .slice(1)
      .map((segment) => ({ content: segment.text.trim() }))
      .filter((part) => part.content.length > 0);

    const request: CreatePostRequest = {
      content: segments[0]?.text.trim() ?? '',
      replyToId: replyTo?.id ?? null,
      quotePostId: quotePost?.id ?? null,
      topics: requestTopics,
      media: chart ? [chart] : null,
      codeCard:
        code && code.code.trim().length > 0
          ? {
              language: code.language,
              filename: code.filename.trim() || undefined,
              code: code.code,
            }
          : null,
      poll: poll
        ? {
            options: poll.options.map((option) => option.trim()).filter(Boolean),
            durationHours: poll.hours,
          }
        : null,
      threadParts: threadParts.length > 0 ? threadParts : undefined,
    };

    try {
      if (onSubmit) {
        await onSubmit(request);
      } else {
        const created = await api.createPost(request);
        const post = created.posts[0];
        if (post) onSubmitted?.(post);
      }
      resetDraft();
      setFocused(false);
    } catch {
      setError('Could not post. Your draft is still here.');
    } finally {
      setSubmitting(false);
    }
  };

  const onContainerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === 'Escape' && onCancel) {
      event.preventDefault();
      onCancel();
    }
  };

  const onTextareaKeyDown = (_event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    // Handled by onContainerKeyDown so Cmd/Ctrl+Enter works from poll & code inputs too.
  };

  const onContainerClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (target.closest('button, input, textarea, select, a')) return;
    segmentRefs.current[safeIndex]?.focus();
  };

  const addOption = (): void => {
    setPoll((prev) =>
      prev && prev.options.length < MAX_OPTIONS
        ? { ...prev, options: [...prev.options, ''] }
        : prev,
    );
  };

  const removeOption = (index: number): void => {
    setPoll((prev) =>
      prev && prev.options.length > MIN_OPTIONS
        ? { ...prev, options: prev.options.filter((_, i) => i !== index) }
        : prev,
    );
  };

  const updateOption = (index: number, value: string): void => {
    setPollTouched(true);
    setPoll((prev) =>
      prev
        ? {
            ...prev,
            options: prev.options.map((option, i) => (i === index ? value : option)),
          }
        : prev,
    );
  };

  const attachChart = (preset: (typeof CHART_PRESETS)[number]): void => {
    setChart({ ...preset.media, seed: `${preset.id}-${Date.now()}` });
    setVisualsOpen(false);
  };

  return (
    <div
      className={cx(
        mode === 'modal' ? 'px-5 pt-4 pb-5' : 'px-5 py-4',
      )}
      onClick={onContainerClick}
      onKeyDown={onContainerKeyDown}
    >
      {replyTo && (
        <p className="mb-2 pl-[46px] text-[13.5px] text-ink-secondary">
          Replying to{' '}
          <button
            type="button"
            className="font-mono text-[12.5px] text-brand-ink hover:underline"
            onClick={() => segmentRefs.current[0]?.focus()}
          >
            @{replyTo.author.handle}
          </button>
        </p>
      )}

      <div className="flex flex-col">
        {segments.map((segment, index) => (
          <div key={segment.key} className="grid grid-cols-[34px_minmax(0,1fr)] gap-3">
            <div className="flex flex-col items-center self-stretch">
              <Avatar seed={currentUser.handle} color={currentUser.avatarColor} avatarUrl={currentUser.avatarUrl} displayName={currentUser.displayName} size={34} />
              {index < segments.length - 1 && (
                <span
                  aria-hidden="true"
                  className="mt-1.5 w-0.5 flex-1 rounded-pill bg-hairline-strong"
                />
              )}
            </div>

            <div className={segments.length > 1 ? 'min-w-0 pb-2' : 'min-w-0'}>
              {segments.length > 1 && (
                <div className="mb-1 flex h-7 items-center justify-between">
                  <span className="text-2xs tabular-nums text-ink-tertiary">
                    {index + 1}/{segments.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeSegment(index)}
                    aria-label={`Remove post ${index + 1}`}
                    className="grid size-7 place-items-center rounded-full text-ink-tertiary transition-colors hover:bg-wash hover:text-danger-ink"
                  >
                    <TrashIcon size={14} />
                  </button>
                </div>
              )}

              <AutoTextarea
                value={segment.text}
                onChange={(value) => updateSegment(index, value)}
                onFocus={() => {
                  setFocused(true);
                  setActiveIndex(index);
                }}
                onKeyDown={onTextareaKeyDown}
                onElement={(node) => {
                  segmentRefs.current[index] = node;
                }}
                placeholder={
                  index === 0
                    ? placeholder
                    : segments.length > 1
                      ? 'Keep the thread going'
                      : placeholder
                }
                ariaLabel={
                  segments.length > 1 ? `Post ${index + 1} of ${segments.length}` : 'Post text'
                }
                autoFocus={autoFocus && index === 0}
              />
            </div>
          </div>
        ))}
      </div>

      <div>
        {hasBody && (
          <button
            type="button"
            onClick={addSegment}
            className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-pill border border-dashed border-hairline-strong px-3 text-sm font-medium text-ink-secondary transition-colors hover:border-brand hover:text-brand-ink"
          >
            <PlusIcon size={16} />
            Add another post
          </button>
        )}

        {hashtagTopics.length > 0 && topics.length === 0 && (
          <p className="mt-2 text-2xs text-ink-tertiary">
            Tagged from your hashtags:{' '}
            {hashtagTopics
              .map((slug) => TOPIC_LIST.find((topic) => topic.slug === slug)?.label ?? slug)
              .join(', ')}
          </p>
        )}

        {expanded && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Topics">
            {TOPIC_LIST.map((topic) => {
              const on = topics.includes(topic.slug);
              return (
                <button
                  key={topic.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleTopic(topic.slug)}
                  className={cx(
                    'h-8 rounded-pill border px-3 text-2xs font-semibold transition-colors',
                    on
                      ? 'border-transparent bg-brand-tint text-brand-ink'
                      : 'border-hairline text-ink-secondary hover:bg-wash',
                  )}
                >
                  {topic.label}
                </button>
              );
            })}
          </div>
        )}

        {poll && (
          <div className="mt-3 rounded-lg border border-hairline p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-secondary">Poll</span>
              <div className="flex items-center gap-1">
                <select
                  aria-label="Poll duration"
                  value={poll.hours}
                  onChange={(event) =>
                    setPoll((prev) =>
                      prev ? { ...prev, hours: Number(event.target.value) } : prev,
                    )
                  }
                  className="h-8 rounded-pill border border-hairline-strong bg-canvas px-2.5 text-2xs font-semibold text-ink"
                >
                  {DURATIONS.map((duration) => (
                    <option key={duration.hours} value={duration.hours}>
                      {duration.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setPoll(null);
                    setPollTouched(false);
                  }}
                  aria-label="Remove poll"
                  className="grid size-8 place-items-center rounded-full text-ink-secondary transition-colors hover:bg-wash hover:text-danger-ink"
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-col gap-2">
              {poll.options.map((option, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <input
                    value={option}
                    onChange={(event) => updateOption(index, event.target.value)}
                    maxLength={MAX_OPTION_LENGTH}
                    placeholder={`Option ${index + 1}`}
                    aria-label={`Option ${index + 1}`}
                    className="h-9 w-full rounded-sm border border-hairline-strong bg-canvas px-3 text-sm text-ink outline-none transition-colors placeholder:text-ink-tertiary focus:border-brand focus:ring-2 focus:ring-brand-tint"
                  />
                  {poll.options.length > MIN_OPTIONS && (
                    <button
                      type="button"
                      onClick={() => removeOption(index)}
                      aria-label={`Remove option ${index + 1}`}
                      className="grid size-7 shrink-0 place-items-center rounded-full text-ink-tertiary transition-colors hover:bg-wash hover:text-danger-ink"
                    >
                      <CloseIcon size={14} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {poll.options.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={addOption}
                className="mt-2 inline-flex min-h-[36px] items-center rounded px-1 text-sm font-semibold text-brand-ink hover:underline"
              >
                Add option
              </button>
            )}

            {pollError && pollTouched ? (
              <p className="mt-1.5 text-xs text-danger-ink">{pollError}</p>
            ) : pollError ? (
              <p className="mt-1.5 text-2xs text-ink-secondary">Enter at least 2 options</p>
            ) : (
              <p className="mt-1.5 text-2xs tabular-nums text-ink-tertiary">
                {poll.options.filter((option) => option.trim()).length}/{MAX_OPTIONS} options
              </p>
            )}
          </div>
        )}

        {code && (
          <div className="mt-3 rounded-lg border border-hairline p-3">
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Code language"
                value={code.language}
                onChange={(event) =>
                  setCode((prev) =>
                    prev ? { ...prev, language: event.target.value } : prev,
                  )
                }
                className="h-8 rounded-sm border border-hairline-strong bg-canvas px-2 text-2xs font-semibold text-ink"
              >
                {LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {language}
                  </option>
                ))}
              </select>
              <input
                value={code.filename}
                onChange={(event) =>
                  setCode((prev) =>
                    prev ? { ...prev, filename: event.target.value } : prev,
                  )
                }
                placeholder="filename.ts"
                aria-label="Code filename"
                className="h-8 min-w-0 flex-1 rounded-sm border border-hairline-strong bg-canvas px-2 font-mono text-2xs text-ink outline-none placeholder:text-ink-tertiary focus:border-brand"
              />
              <button
                type="button"
                onClick={() => setCode(null)}
                aria-label="Remove code snippet"
                className="grid size-8 shrink-0 place-items-center rounded-full text-ink-secondary transition-colors hover:bg-wash hover:text-danger-ink"
              >
                <TrashIcon size={14} />
              </button>
            </div>

            <textarea
              value={code.code}
              onChange={(event) =>
                setCode((prev) => (prev ? { ...prev, code: event.target.value } : prev))
              }
              spellCheck={false}
              rows={5}
              maxLength={MAX_CODE_LENGTH}
              placeholder="Paste a snippet"
              aria-label="Code snippet"
              className="mt-2 w-full resize-y rounded-sm border border-hairline-strong bg-soft p-2 font-mono text-xs leading-[1.54] text-ink outline-none placeholder:text-ink-tertiary focus:border-brand"
            />

            <p className="mt-1 text-2xs tabular-nums text-ink-tertiary">
              {code.code.length}/{MAX_CODE_LENGTH}
            </p>
          </div>
        )}

        {visualsOpen && (
          <div className="mt-3 rounded-lg border border-hairline p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-secondary">Attach a visual</span>
              <button
                type="button"
                onClick={() => setVisualsOpen(false)}
                aria-label="Close visual picker"
                className="grid size-7 place-items-center rounded-full text-ink-tertiary hover:bg-wash"
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {CHART_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => attachChart(preset)}
                  className="rounded-md border border-hairline px-2.5 py-2 text-left transition-colors hover:border-brand hover:bg-brand-tint"
                >
                  <span className="block text-sm font-semibold text-ink">{preset.label}</span>
                  <span className="mt-0.5 block text-2xs text-ink-secondary">
                    {preset.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {chart && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-hairline px-3 py-2">
            <span className="shrink-0 text-brand">
              <ImageIcon size={18} />
            </span>
            <span className="min-w-0 flex-1 truncate text-sm text-ink">
              {chart.title ?? 'Attached visual'}
            </span>
            <span className="shrink-0 text-2xs text-ink-tertiary">{CHART_LABELS[chart.kind]}</span>
            <button
              type="button"
              onClick={() => setChart(null)}
              aria-label="Remove visual"
              className="grid size-6 shrink-0 place-items-center rounded-full text-ink-tertiary hover:bg-wash hover:text-danger-ink"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}

        {embedded && (
          <div className="mt-3">
            <p className="mb-1.5 text-2xs font-semibold text-ink-tertiary">
              {replyTo ? 'Replying to' : 'Quoting'}
            </p>
            <EmbeddedPost post={embedded} />
          </div>
        )}

        <div className="mt-3 flex items-center gap-1.5 border-t border-hairline-soft pt-3">
          <ToolButton
            label={code ? 'Remove code snippet' : 'Add a code snippet'}
            text="Code"
            active={code !== null}
            onClick={() => {
              setFocused(true);
              setCode((prev) =>
                prev ? null : { language: 'typescript', filename: '', code: '' },
              );
            }}
          >
            <CodeIcon size={15} />
          </ToolButton>
          <ToolButton
            label={poll ? 'Remove poll' : 'Add a poll'}
            text="Poll"
            active={poll !== null}
            onClick={() => {
              setFocused(true);
              setPollTouched(false);
              setPoll((prev) => (prev ? null : { options: ['', ''], hours: 24 }));
            }}
          >
            <PollIcon size={15} />
          </ToolButton>
          <ToolButton
            label="Attach a visual"
            text="Chart"
            active={chart !== null || visualsOpen}
            onClick={() => {
              setFocused(true);
              setVisualsOpen((prev) => !prev);
            }}
          >
            <ImageIcon size={15} />
          </ToolButton>

          <div className="ml-auto flex items-center gap-3">
            {used > 0 && <CharRing used={used} remaining={remaining} />}
            <span aria-live="polite" className="sr-only">
              {remaining <= 0
                ? 'Over the character limit'
                : remaining <= 20
                  ? `${remaining} characters left`
                  : ''}
            </span>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!canSubmit}
              aria-disabled={!canSubmit}
              className="inline-flex h-[34px] min-w-[68px] items-center justify-center rounded-[9px] bg-brand-solid px-4 font-display text-[13.5px] font-bold text-white shadow-[0_1px_2px_rgb(14_107_88/0.25)] transition-all hover:bg-brand-solid-hover active:scale-[0.97] disabled:bg-brand-solid/55 disabled:text-white disabled:shadow-none disabled:active:scale-100"
            >
              {submitting ? (
                <span
                  aria-hidden="true"
                  className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                />
              ) : (
                'Post'
              )}
              <span className="sr-only">{submitting ? 'Posting' : ''}</span>
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-2 text-sm text-danger-ink">
            {error}
          </p>
        )}

      </div>
    </div>
  );
}

function EmbeddedPost({ post }: { post: Post }) {
  return (
    <div className="rounded-lg border border-hairline px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-xs text-ink-secondary">
        <Avatar seed={post.author.handle} color={post.author.avatarColor} avatarUrl={post.author.avatarUrl} displayName={post.author.displayName} size={20} />
        <span className="font-semibold text-ink">{post.author.displayName}</span>
        {post.author.verifiedType !== 'none' && (
          <VerifiedBadge type={post.author.verifiedType} />
        )}
        <span className="truncate">@{post.author.handle}</span>
      </div>
      <p className="mt-1.5 line-clamp-3 text-sm leading-body text-ink-secondary">{post.content}</p>
    </div>
  );
}

function ToolButton({
  label,
  text,
  active,
  onClick,
  children,
}: {
  label: string;
  text: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cx(
        'inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-semibold transition-colors',
        active
          ? 'bg-brand-tint text-brand-ink'
          : 'bg-desk text-ink-secondary hover:bg-sunken hover:text-ink',
      )}
    >
      {children}
      <span>{text}</span>
    </button>
  );
}

function CharRing({ used, remaining }: { used: number; remaining: number }) {
  const radius = 12;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(Math.max(used, 0) / LIMIT, 1);
  const tone =
    remaining <= 0
      ? 'var(--color-danger)'
      : remaining <= 20
        ? 'var(--color-quote)'
        : 'var(--color-brand)';

  return (
    <span className="relative grid size-[30px] place-items-center" aria-hidden="true">
      <svg width={30} height={30} viewBox="0 0 30 30">
        <circle cx="15" cy="15" r={radius} fill="none" stroke="var(--color-sunken)" strokeWidth={3} />
        <circle
          cx="15"
          cy="15"
          r={radius}
          fill="none"
          stroke={tone}
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          transform="rotate(-90 15 15)"
          style={{ transition: 'stroke-dashoffset 120ms linear, stroke 120ms' }}
        />
      </svg>
      {remaining <= 20 && (
        <span
          className="absolute text-[11px] font-bold tabular-nums"
          style={{ color: tone }}
        >
          {remaining}
        </span>
      )}
    </span>
  );
}

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

function AutoTextarea({
  value,
  onChange,
  placeholder,
  autoFocus,
  ariaLabel,
  onFocus,
  onKeyDown,
  onElement,
  maxHeight = 320,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  ariaLabel: string;
  onFocus?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onElement?: (node: HTMLTextAreaElement | null) => void;
  maxHeight?: number;
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    if (SUPPORTS_FIELD_SIZING) return;
    const node = localRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, maxHeight)}px`;
  }, [value, maxHeight]);

  return (
    <textarea
      ref={(node) => {
        localRef.current = node;
        onElement?.(node);
      }}
      data-autofocus={autoFocus ? '' : undefined}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      rows={1}
      style={
        SUPPORTS_FIELD_SIZING
          ? ({ fieldSizing: 'content', maxHeight } as CSSProperties)
          : { maxHeight }
      }
      className="min-h-9 w-full resize-none border-0 bg-transparent pt-1 text-[16px] leading-[1.5] text-ink outline-none placeholder:text-ink-tertiary"
    />
  );
}
