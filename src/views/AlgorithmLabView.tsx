import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AlgorithmProfile, AlgorithmSettings, Id, RecentSignalSummary, SignalType } from '../../shared/types';
import { TOPIC_LIST, TOPIC_MAP } from '../../shared/topics';
import { api } from '../lib/api';
import { formatCompact, formatRelativeTime } from '../lib/format';
import { CheckIcon, EyeOffIcon, PlayIcon, SlidersIcon, PauseIcon, SparklesIcon, TrashIcon } from '../components/Icons';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface AlgorithmLabViewProps {
  profile: AlgorithmProfile;
  onProfileChange: (profile: AlgorithmProfile) => void;
  onNavigate: (path: string) => void;
  onToast: (message: string, action?: ToastAction) => void;
}

type DialKey = 'discoveryMix' | 'recencyBias' | 'debateEnergy' | 'explorationRate' | 'diversityStrength' | 'learningRate';

interface DialSpec {
  key: DialKey;
  label: string;
  min: number;
  max: number;
  step: number;
  left: string;
  right: string;
  description: string;
  readout: (value: number) => string;
  hint: (value: number) => string;
}

const DIALS: DialSpec[] = [
  {
    key: 'discoveryMix',
    label: 'Discovery mix',
    min: 0,
    max: 1,
    step: 0.01,
    left: 'Following',
    right: 'Out of network',
    description: 'How much of the feed comes from accounts you do not follow yet.',
    readout: (v) => `${Math.round(v * 100)}% out of network`,
    hint: (v) =>
      v < 0.25
        ? 'Mostly people you already follow. Safe, but the feed will repeat itself.'
        : v > 0.75
          ? 'Aggressive discovery. Expect more surprises and more misses.'
          : 'A balanced mix of your network and adjacent voices.',
  },
  {
    key: 'recencyBias',
    label: 'Recency bias',
    min: 0,
    max: 1,
    step: 0.01,
    left: 'Popular, timeless',
    right: 'Breaking fresh',
    description: 'How quickly a post loses value as it ages.',
    readout: (v) => `${Math.round(v * 100)}% freshness weight`,
    hint: (v) =>
      v < 0.2
        ? 'Older, proven posts can outrank something posted an hour ago.'
        : v > 0.75
          ? 'Only the last few hours matter. The feed will churn faster.'
          : 'Fresh posts get a lift without burying good older writing.',
  },
  {
    key: 'debateEnergy',
    label: 'Debate energy',
    min: 0,
    max: 1,
    step: 0.01,
    left: 'Informative',
    right: 'High reply momentum',
    description: 'Reward for posts that pull replies and quotes.',
    readout: (v) => `${Math.round(v * 100)}% conversation weight`,
    hint: (v) =>
      v < 0.2
        ? 'Calm, informational feed. Fewer arguments in your timeline.'
        : v > 0.75
          ? 'Argumentative by design. Replies and quotes dominate the ranking.'
          : 'Posts that start a real conversation get a moderate boost.',
  },
  {
    key: 'explorationRate',
    label: 'Serendipity exploration',
    min: 0,
    max: 0.4,
    step: 0.005,
    left: '0%',
    right: '40%',
    description: 'Share of slots reserved for uncertainty-bounded experiments.',
    readout: (v) => `${(v * 100).toFixed(1)}% exploration slots`,
    hint: (v) =>
      v === 0
        ? 'No exploration. The ranker can only exploit what it already knows.'
        : `About ${Math.max(1, Math.round(v * 20))} of every 20 posts are deliberate experiments.`,
  },
  {
    key: 'diversityStrength',
    label: 'Diversity strength',
    min: 0,
    max: 1,
    step: 0.01,
    left: 'Off',
    right: 'Maximum spread',
    description: 'Penalty for repeating the same author or topic back to back.',
    readout: (v) => `${Math.round(v * 100)}% spreading`,
    hint: (v) =>
      v < 0.15
        ? 'A single author can own the whole screen.'
        : v > 0.8
          ? 'Strict spreading. Expect a wider, more fragmented timeline.'
          : 'Repeated authors get pushed apart without removing them.',
  },
  {
    key: 'learningRate',
    label: 'Adaptation speed',
    min: 0.2,
    max: 2,
    step: 0.05,
    left: 'Slow',
    right: 'Fast',
    description: 'Multiplier on the online EMA that learns from each signal.',
    readout: (v) => `${v.toFixed(2)}× learning rate`,
    hint: (v) =>
      v < 0.6
        ? 'Stable taste profile. One stray like will not reshape the feed.'
        : v > 1.4
          ? 'Highly reactive. A few dwells can swing the next ranking pass.'
          : 'One strong signal moves the profile meaningfully within a session.',
  },
];

const IMPLICIT_SIGNALS: SignalType[] = ['dwell', 'expand', 'skip', 'open_thread', 'media_open', 'profile_click'];

function signalValue(signal: RecentSignalSummary): string {
  if (signal.type === 'dwell') return `${(signal.value / 1000).toFixed(1)}s`;
  if (signal.value === 0) return '—';
  return `${signal.value > 0 ? '+' : ''}${signal.value.toFixed(2)}`;
}

function Card({ title, subtitle, children, action }: { title: string; subtitle?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[var(--color-hairline)] bg-white p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold leading-6 text-[var(--color-ink)]">{title}</h2>
          {subtitle ? (
            <p className="mt-0.5 text-[13px] leading-4 text-[var(--color-ink-secondary)]">{subtitle}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Dial({ spec, value, onChange }: { spec: DialSpec; value: number; onChange: (value: number) => void }) {
  const pct = ((value - spec.min) / (spec.max - spec.min)) * 100;
  return (
    <div className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={`dial-${spec.key}`} className="text-[15px] font-semibold text-[var(--color-ink)]">
          {spec.label}
        </label>
        <span className="font-mono text-[12px] tabular-nums text-[var(--color-ink-secondary)]">
          {spec.readout(value)}
        </span>
      </div>
      <p className="mt-0.5 text-[13px] leading-4 text-[var(--color-ink-secondary)]">{spec.description}</p>
      <div className="mt-2.5 flex items-center gap-2">
        <span className="w-[104px] shrink-0 text-right text-[12px] text-[var(--color-ink-tertiary)]">{spec.left}</span>
        <div className="relative h-4 min-w-0 flex-1 focus-within:rounded-full focus-within:ring-2 focus-within:ring-[var(--color-brand-ring)]">
          <span className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-[var(--color-sunken)]" aria-hidden="true" />
          <span
            className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-[var(--color-brand)]"
            style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
            aria-hidden="true"
          />
          <span
            className="pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--color-brand)] bg-white"
            style={{ left: `${Math.max(0, Math.min(100, pct))}%` }}
            aria-hidden="true"
          />
          <input
            id={`dial-${spec.key}`}
            type="range"
            min={spec.min}
            max={spec.max}
            step={spec.step}
            value={value}
            aria-valuetext={spec.readout(value)}
            onChange={(event) => onChange(Number(event.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <span className="w-[132px] shrink-0 text-[12px] text-[var(--color-ink-tertiary)]">{spec.right}</span>
      </div>
      <p className="mt-1.5 text-[12px] leading-4 text-[var(--color-ink-tertiary)]">{spec.hint(value)}</p>
    </div>
  );
}

function DivergingBar({ weight }: { weight: number }) {
  const magnitude = Math.min(1, Math.abs(weight)) * 50;
  const positive = weight >= 0;
  return (
    <div className="relative h-2 w-full rounded-full bg-[var(--color-sunken)]" aria-hidden="true">
      <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-[var(--color-hairline-strong)]" />
      <span
        className="absolute top-0 h-full rounded-full"
        style={{
          width: `${magnitude}%`,
          left: positive ? '50%' : `${50 - magnitude}%`,
          background: positive ? 'var(--color-brand)' : 'var(--color-danger)',
        }}
      />
    </div>
  );
}

function formatWeight(weight: number): string {
  return `${weight >= 0 ? '+' : '-'}${Math.abs(weight).toFixed(2)}`;
}

const FORMAT_LABELS: Record<string, string> = {
  text: 'Text',
  media: 'Media',
  code: 'Code',
  poll: 'Poll',
  link: 'Link',
  quote: 'Quote',
  thread: 'Thread',
};

export function AlgorithmLabView({ profile, onProfileChange, onNavigate, onToast }: AlgorithmLabViewProps) {
  const [draft, setDraft] = useState<AlgorithmSettings>(profile.settings);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const pendingRef = useRef<Partial<AlgorithmSettings>>({});
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (Object.keys(pendingRef.current).length) return;
    setDraft(profile.settings);
  }, [profile.settings]);

  const flush = useCallback(async () => {
    const patch = pendingRef.current;
    pendingRef.current = {};
    if (!Object.keys(patch).length) return;
    setSaving(true);
    try {
      const next = await api.updateAlgorithmSettings(patch);
      onProfileChange(next);
    } catch {
      onToast('Could not save that tuning change.');
      setDraft(profile.settings);
    } finally {
      setSaving(false);
    }
  }, [onProfileChange, onToast, profile.settings]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const setDial = useCallback(
    (key: DialKey, value: number) => {
      setDraft((prev) => ({ ...prev, [key]: value }));
      pendingRef.current = { ...pendingRef.current, [key]: value };
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => void flush(), 320);
    },
    [flush],
  );

  const toggleSim = useCallback(async () => {
    const next = !draft.simEnabled;
    setDraft((prev) => ({ ...prev, simEnabled: next }));
    try {
      const updated = await api.updateAlgorithmSettings({ simEnabled: next });
      onProfileChange(updated);
      onToast(next ? 'Live network simulation is on.' : 'Live network simulation is paused.');
    } catch {
      setDraft((prev) => ({ ...prev, simEnabled: !next }));
      onToast('Could not change the simulation state.');
    }
  }, [draft.simEnabled, onProfileChange, onToast]);

  const reset = useCallback(async () => {
    setResetting(true);
    try {
      const next = await api.resetAlgorithmProfile();
      onProfileChange(next);
      onToast('Learned profile reset.', {
        label: 'Open feed',
        onClick: () => onNavigate('/'),
      });
    } catch {
      onToast('Could not reset the learned profile.');
    } finally {
      setResetting(false);
    }
  }, [onNavigate, onProfileChange, onToast]);

  const unmuteTopic = useCallback(
    async (topic: string) => {
      try {
        const next = await api.unmuteTopic(topic);
        onProfileChange(next);
        onToast(`Unmuted ${TOPIC_MAP.get(topic)?.label ?? topic}.`);
      } catch {
        onToast('Could not unmute that topic.');
      }
    },
    [onProfileChange, onToast],
  );

  const unmuteAuthor = useCallback(
    async (authorId: Id) => {
      try {
        const next = await api.unmuteAuthor(authorId);
        onProfileChange(next);
        onToast('Author unmuted.');
      } catch {
        onToast('Could not unmute that author.');
      }
    },
    [onProfileChange, onToast],
  );

  const weightByTopic = useMemo(() => {
    const map = new Map<string, { weight: number; delta?: number }>();
    for (const entry of profile.topics) {
      map.set(entry.topic, { weight: entry.weight, delta: entry.delta });
    }
    return map;
  }, [profile.topics]);

  const topicRows = useMemo(
    () =>
      TOPIC_LIST.map((topic) => ({
        topic,
        weight: weightByTopic.get(topic.slug)?.weight ?? 0,
        delta: weightByTopic.get(topic.slug)?.delta,
      })).sort((a, b) => b.weight - a.weight),
    [weightByTopic],
  );

  const authors = useMemo(
    () => [...profile.authors].sort((a, b) => b.weight - a.weight).slice(0, 8),
    [profile.authors],
  );

  const formats = useMemo(() => {
    const entries = Object.entries(profile.formats ?? {});
    const keys = ['text', 'media', 'code', 'poll', 'link', 'quote', 'thread'];
    const ordered = keys.map((key) => ({ key, value: profile.formats?.[key] ?? 0 }));
    const extras = entries.filter(([key]) => !keys.includes(key)).map(([key, value]) => ({ key, value }));
    return [...ordered, ...extras].sort((a, b) => b.value - a.value);
  }, [profile.formats]);

  const maxFormat = Math.max(0.0001, ...formats.map((entry) => Math.abs(entry.value)));
  const authorNameById = useMemo(() => {
    const map = new Map<Id, string>();
    for (const author of profile.authors) map.set(author.authorId, author.displayName);
    return map;
  }, [profile.authors]);

  const signals = useMemo(
    () => [...profile.recentSignals].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20),
    [profile.recentSignals],
  );

  return (
    <div>
      <div className="border-b border-[var(--color-hairline)] px-4 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-brand-tint)] text-[var(--color-brand)]">
                <SlidersIcon size={18} />
              </span>
              <h1
                className="text-[24px] font-bold leading-7 text-[var(--color-ink)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Algorithm Studio
              </h1>
            </div>
            <p className="mt-1 max-w-[520px] text-[14px] leading-5 text-[var(--color-ink-secondary)]">
              Your feed, explained. Adjust the dials and the next page is ranked with the new weights.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void reset()}
              disabled={resetting}
              className="flex items-center gap-1.5 rounded-full border border-[var(--color-hairline-strong)] px-3.5 py-1.5 text-[13px] font-semibold text-[var(--color-danger-ink)] transition-colors hover:bg-[var(--color-danger-tint)] disabled:text-[var(--color-disabled-ink)]"
            >
              <TrashIcon size={15} />
              {resetting ? 'Resetting…' : 'Reset learned profile'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="rounded-full bg-[var(--color-brand-solid)] px-3.5 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--color-brand-solid-hover)]"
            >
              Open feed
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'Signals processed', value: formatCompact(profile.signalsProcessed), mono: true },
            { label: 'Exploration rate', value: `${(draft.explorationRate * 100).toFixed(1)}%`, mono: true },
            { label: 'Simulation', value: draft.simEnabled ? 'Live' : 'Paused', mono: false },
            { label: 'Profile updated', value: formatRelativeTime(profile.updatedAt), mono: false },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-[var(--color-hairline)] px-3 py-2">
              <p className="text-[12px] leading-4 text-[var(--color-ink-secondary)]">{stat.label}</p>
              <p
                className={
                  stat.mono
                    ? 'text-[17px] font-semibold leading-6 tabular-nums text-[var(--color-ink)]'
                    : 'text-[17px] font-semibold leading-6 text-[var(--color-ink)]'
                }
              >
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-4 px-4 py-4">
        <Card
          title="Live tuning dials"
          subtitle="Changes are saved as you drag and applied to the next ranking pass."
          action={
            <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-soft)] px-2.5 py-1 font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
              {saving ? (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-brand)]" aria-hidden="true" />
                  saving
                </>
              ) : (
                <>
                  <CheckIcon size={12} />
                  saved
                </>
              )}
            </span>
          }
        >
          <div className="divide-y divide-[var(--color-hairline)]">
            {DIALS.map((spec) => (
              <Dial key={spec.key} spec={spec} value={draft[spec.key]} onChange={(value) => setDial(spec.key, value)} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => void toggleSim()}
            className="mt-3 flex w-full items-center justify-between rounded-xl border border-[var(--color-hairline)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--color-wash)]"
          >
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-[var(--color-ink)]">Live network simulation</span>
              <span className="block text-[12px] leading-4 text-[var(--color-ink-secondary)]">
                {draft.simEnabled
                  ? 'Reactions and new posts arrive from the simulated network.'
                  : 'The network is frozen. Only your own actions create signals.'}
              </span>
            </span>
            <span
              className={
                draft.simEnabled
                  ? 'flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-repost-tint)] px-2.5 py-1 text-[12px] font-semibold text-[var(--color-repost-ink)]'
                  : 'flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-sunken)] px-2.5 py-1 text-[12px] font-semibold text-[var(--color-ink-secondary)]'
              }
            >
              {draft.simEnabled ? <PlayIcon size={12} /> : <PauseIcon size={12} />}
              {draft.simEnabled ? 'Live' : 'Paused'}
            </span>
          </button>
        </Card>

        <Card
          title="Your learned topic weights"
          subtitle="Exponential moving averages over every signal you have produced. Range -1.00 to +1.00."
        >
          <ul className="space-y-2.5">
            {topicRows.map(({ topic, weight, delta }) => (
              <li key={topic.slug} className="grid grid-cols-[104px_minmax(0,1fr)_56px] items-center gap-3">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: topic.accent }} aria-hidden="true" />
                  <span className="truncate text-[13px] text-[var(--color-ink)]">{topic.label}</span>
                </span>
                <DivergingBar weight={weight} />
                <span className="text-right font-mono text-[12px] tabular-nums text-[var(--color-ink)]">
                  {formatWeight(weight)}
                  {delta !== undefined && Math.abs(delta) >= 0.005 ? (
                    <span
                      className={
                        delta > 0
                          ? 'ml-1 text-[10px] text-[var(--color-success-ink)]'
                          : 'ml-1 text-[10px] text-[var(--color-ink-tertiary)]'
                      }
                    >
                      {formatWeight(delta)}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Top author affinities" subtitle="Who the ranker believes you read on purpose.">
            {authors.length ? (
              <ul className="space-y-2">
                {authors.map((author) => (
                  <li key={author.authorId} className="flex items-center gap-2.5">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold text-white"
                      style={{ background: author.avatarColor }}
                      aria-hidden="true"
                    >
                      {author.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-[var(--color-ink)]">
                        {author.displayName}
                      </span>
                      <span className="block truncate text-[11px] text-[var(--color-ink-secondary)]">
                        @{author.handle}
                      </span>
                    </span>
                    <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-[var(--color-sunken)]" aria-hidden="true">
                      <span
                        className="block h-full rounded-full bg-[var(--color-brand)]"
                        style={{ width: `${Math.min(100, Math.abs(author.weight) * 100)}%` }}
                      />
                    </span>
                    <span className="w-11 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
                      {formatWeight(author.weight)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-[var(--color-ink-secondary)]">
                No author affinity yet. A few likes and profile visits will seed it.
              </p>
            )}
          </Card>

          <Card title="Format preferences" subtitle="Which shapes of post hold your attention.">
            <ul className="space-y-2">
              {formats.map((entry) => (
                <li key={entry.key} className="flex items-center gap-3">
                  <span className="w-16 shrink-0 text-[13px] text-[var(--color-ink)]">
                    {FORMAT_LABELS[entry.key] ?? entry.key}
                  </span>
                  <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--color-sunken)]" aria-hidden="true">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${Math.max(0, Math.min(100, (Math.abs(entry.value) / maxFormat) * 100))}%`,
                        background: entry.value < 0 ? 'var(--color-danger)' : 'var(--color-brand)',
                      }}
                    />
                  </span>
                  <span className="w-11 shrink-0 text-right font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
                    {formatWeight(entry.value)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <Card
          title="Muted topics and authors"
          subtitle="Muted signals are strong negatives. Unmute to let them back into ranking."
          action={
            <span className="rounded-full bg-[var(--color-soft)] px-2.5 py-1 font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
              {profile.mutedTopics.length + profile.mutedAuthors.length}
            </span>
          }
        >
          {profile.mutedTopics.length + profile.mutedAuthors.length === 0 ? (
            <p className="flex items-center gap-2 text-[13px] text-[var(--color-ink-secondary)]">
              <EyeOffIcon size={14} />
              Nothing muted. Use the post menu to mute a topic or an author.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {profile.mutedTopics.map((topic) => (
                <button
                  key={`topic-${topic}`}
                  type="button"
                  onClick={() => void unmuteTopic(topic)}
                  className="group flex items-center gap-1.5 rounded-full border border-[var(--color-hairline-strong)] px-3 py-1 text-[12px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-brand)] hover:text-[var(--color-brand-ink)]"
                >
                  {TOPIC_MAP.get(topic)?.label ?? topic}
                  <span className="text-[var(--color-ink-tertiary)] group-hover:text-[var(--color-brand-ink)]">Unmute</span>
                </button>
              ))}
              {profile.mutedAuthors.map((authorId) => (
                <button
                  key={`author-${authorId}`}
                  type="button"
                  onClick={() => void unmuteAuthor(authorId)}
                  className="group flex items-center gap-1.5 rounded-full border border-[var(--color-hairline-strong)] px-3 py-1 text-[12px] font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-brand)] hover:text-[var(--color-brand-ink)]"
                >
                  {authorNameById.get(authorId) ?? `Author ${authorId}`}
                  <span className="text-[var(--color-ink-tertiary)] group-hover:text-[var(--color-brand-ink)]">Unmute</span>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Live signal feed"
          subtitle="The last 20 events the learner saw. Your pauses count as much as your likes."
          action={
            <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-soft)] px-2.5 py-1 font-mono text-[11px] tabular-nums text-[var(--color-ink-secondary)]">
              <SparklesIcon size={12} />
              {signals.length} events
            </span>
          }
        >
          {signals.length ? (
            <div className="overflow-hidden rounded-xl border border-[var(--color-hairline)]">
              <ul className="divide-y divide-[var(--color-hairline)]">
                {signals.map((signal) => {
                  const implicit = IMPLICIT_SIGNALS.includes(signal.type);
                  const impact = signal.type === 'dwell' ? 0 : signal.value;
                  return (
                    <li key={signal.id} className="flex items-center gap-2 px-3 py-1.5 font-mono text-[11px] tabular-nums">
                      <span className="w-12 shrink-0 text-[var(--color-ink-tertiary)]">
                        {formatRelativeTime(signal.createdAt)}
                      </span>
                      <span
                        className="w-24 shrink-0 truncate rounded px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          background: implicit ? 'var(--color-sunken)' : 'var(--color-brand-tint)',
                          color: implicit ? 'var(--color-ink-secondary)' : 'var(--color-brand-ink)',
                        }}
                        title={implicit ? 'Implicit signal' : 'Explicit signal'}
                      >
                        {signal.type}
                      </span>
                      <span className="w-12 shrink-0 text-[var(--color-ink-secondary)]">{signalValue(signal)}</span>
                      <span className="min-w-0 flex-1 truncate text-[var(--color-ink)]">
                        {signal.topics.length ? signal.topics.join(', ') : '—'}
                      </span>
                      <span
                        className={
                          impact < 0
                            ? 'w-12 shrink-0 text-right text-[var(--color-ink-tertiary)]'
                            : 'w-12 shrink-0 text-right text-[var(--color-success-ink)]'
                        }
                      >
                        {impact === 0 ? '—' : formatWeight(impact)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <p className="text-[13px] text-[var(--color-ink-secondary)]">
              No signals yet. Scroll the feed for a few seconds and they will appear here.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
