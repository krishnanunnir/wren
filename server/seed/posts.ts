// The permanent corpus. 128 standalone posts, 10 threads, 12 polls, 14 quote
// posts and 100+ replies, spread over ~66 hours of history.
//
// Two rules this file obeys that are easy to get wrong:
//   1. Every `topics` entry is a slug from shared/topics.ts. A post tagged
//      "Engineering" falls out of every interest-weighted ranking path.
//   2. Engagement is derived from the author's follower band and the post's
//      age, then jittered deterministically. Hand-typed numbers drift out of
//      band; a 40-minute-old post on a 9K account cannot have 12K likes.
//
// Counts are authored (denormalised), like real platforms: the likes/reposts
// rows we insert are a realistic subset, not every engagement.

import type { CodeCard, CommunityNote, LinkCard, MediaItem } from '../../shared/types.ts';
import { SEED_PERSONAS } from './personas.ts';

export interface SeedEngagement {
  likes: number;
  reposts: number;
  replies: number;
  bookmarks: number;
  views: number;
}

export interface SeedPost {
  key: string;
  handle: string;
  content: string;
  ageMinutes: number;
  topics: string[];
  media?: MediaItem[];
  code?: CodeCard;
  link?: LinkCard;
  note?: CommunityNote;
  engagement: SeedEngagement;
  resurfaced?: boolean;
}

export interface SeedThreadPart {
  content: string;
  media?: MediaItem[];
  code?: CodeCard;
}

export interface SeedThread {
  key: string;
  handle: string;
  ageMinutes: number;
  topics: string[];
  parts: SeedThreadPart[];
  engagement: SeedEngagement;
}

export interface SeedPoll {
  key: string;
  handle: string;
  content: string;
  ageMinutes: number;
  topics: string[];
  options: { label: string; votes: number }[];
  endsInMinutes: number;
  engagement: SeedEngagement;
}

export interface SeedReply {
  key: string;
  handle: string;
  toKey: string;
  content: string;
  ageMinutes: number;
  topics: string[];
  engagement: SeedEngagement;
}

export interface SeedQuote {
  key: string;
  handle: string;
  quoteKey: string;
  content: string;
  ageMinutes: number;
  topics: string[];
  engagement: SeedEngagement;
}

// ---------------------------------------------------------------- scaffolding

const FOLLOWERS = new Map(SEED_PERSONAS.map((p) => [p.handle, p.followersCount]));

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic 0..1 from a key, so every clone gets identical numbers. */
function frac(key: string, salt: string): number {
  return (fnv1a(`${key}#${salt}`) % 10000) / 10000;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

type Band = 'micro' | 'mid' | 'large' | 'huge';

const BANDS: Record<Band, { lo: number; hi: number }> = {
  micro: { lo: 8, hi: 90 },
  mid: { lo: 180, hi: 900 },
  large: { lo: 800, hi: 4000 },
  huge: { lo: 3000, hi: 20000 },
};

/** replies/likes by cluster: humor and sports argue, science and markets don't. */
const REPLY_RATIO: Record<string, [number, number]> = {
  ai: [0.04, 0.09],
  engineering: [0.03, 0.07],
  design: [0.05, 0.12],
  startups: [0.06, 0.14],
  science: [0.02, 0.05],
  culture: [0.04, 0.1],
  sports: [0.09, 0.2],
  markets: [0.04, 0.1],
  cities: [0.05, 0.11],
  humor: [0.12, 0.22],
};

function bandOf(followers: number): Band {
  if (followers >= 150000) return 'huge';
  if (followers >= 60000) return 'large';
  if (followers >= 15000) return 'mid';
  return 'micro';
}

function engagementFor(key: string, handle: string, age: number, heat: number, topic: string): SeedEngagement {
  const band = bandOf(FOLLOWERS.get(handle) ?? 800);
  const b = BANDS[band];
  const ramp = clamp(0.16 + age / 420, 0.16, 1.45);
  const jitter = 0.78 + frac(key, 'likes') * 0.5;
  const raw = (b.lo + (b.hi - b.lo) * 0.45) * heat * ramp * jitter;
  const likes = Math.round(clamp(raw, Math.max(6, Math.round(b.lo * 0.25)), Math.round(b.hi * 1.7)));

  const repostRatio = 0.09 + frac(key, 'reposts') * 0.19;
  const [rlo, rhi] = REPLY_RATIO[topic] ?? [0.04, 0.1];
  const replyRatio = rlo + frac(key, 'replies') * (rhi - rlo);
  const bookmarkRatio = 0.006 + frac(key, 'bookmarks') * 0.013;
  const viewRatio = 38 + frac(key, 'views') * 88;

  return {
    likes,
    reposts: Math.max(1, Math.min(Math.round(likes * repostRatio), Math.max(1, Math.floor(likes * 0.3)))),
    replies: Math.max(1, Math.round(likes * replyRatio)),
    bookmarks: Math.max(1, Math.round(likes * bookmarkRatio)),
    views: Math.max(140, Math.round(likes * viewRatio)),
  };
}

function replyEngagement(key: string, handle: string, age: number): SeedEngagement {
  const f = FOLLOWERS.get(handle) ?? 800;
  const cap = f >= 150000 ? 900 : f >= 60000 ? 320 : f >= 15000 ? 90 : 24;
  const likes = Math.max(
    0,
    Math.round((0.12 + frac(key, 'rl') * 0.88) * cap * clamp(0.2 + age / 300, 0.2, 1.2)),
  );
  return {
    likes,
    reposts: Math.round(likes * 0.1),
    replies: Math.round(likes * 0.05),
    bookmarks: Math.round(likes * 0.01),
    views: Math.max(90, Math.round(likes * 60)),
  };
}

interface Draft {
  key: string;
  handle: string;
  content: string;
  age: number;
  topics: string[];
  heat: number;
  media?: MediaItem[];
  code?: CodeCard;
  link?: LinkCard;
  note?: CommunityNote;
  resurfaced?: boolean;
}

function P(d: Draft): SeedPost {
  const post: SeedPost = {
    key: d.key,
    handle: d.handle,
    content: d.content,
    ageMinutes: d.age,
    topics: d.topics,
    engagement: engagementFor(d.key, d.handle, d.age, d.heat, d.topics[0]),
  };
  if (d.media) post.media = d.media;
  if (d.code) post.code = d.code;
  if (d.link) post.link = d.link;
  if (d.note) post.note = d.note;
  if (d.resurfaced) post.resurfaced = true;
  return post;
}

// ------------------------------------------------------------ media builders

interface LineOpts {
  seed: string;
  alt: string;
  title: string;
  subtitle?: string;
  labels: string[];
  values: number[];
  secondary?: number[];
  unit?: string;
  accent?: string;
  caption?: string;
  aspect?: number;
}

function line(o: LineOpts): MediaItem {
  return {
    kind: 'chart_line',
    seed: o.seed,
    aspect: o.aspect ?? 1.66,
    alt: o.alt,
    title: o.title,
    subtitle: o.subtitle,
    accent: o.accent,
    data: {
      labels: o.labels,
      values: o.values,
      secondaryValues: o.secondary,
      unit: o.unit,
      caption: o.caption,
    },
  };
}

interface BarOpts {
  seed: string;
  alt: string;
  title: string;
  subtitle?: string;
  labels: string[];
  values: number[];
  secondary?: number[];
  unit?: string;
  accent?: string;
  caption?: string;
  aspect?: number;
}

function bar(o: BarOpts): MediaItem {
  return {
    kind: 'chart_bar',
    seed: o.seed,
    aspect: o.aspect ?? 1.66,
    alt: o.alt,
    title: o.title,
    subtitle: o.subtitle,
    accent: o.accent,
    data: {
      labels: o.labels,
      values: o.values,
      secondaryValues: o.secondary,
      unit: o.unit,
      caption: o.caption,
    },
  };
}

interface ArchOpts {
  seed: string;
  alt: string;
  title: string;
  subtitle?: string;
  nodes: string[];
  accent?: string;
  caption?: string;
  aspect?: number;
}

function arch(o: ArchOpts): MediaItem {
  return {
    kind: 'diagram_arch',
    seed: o.seed,
    aspect: o.aspect ?? 1.66,
    alt: o.alt,
    title: o.title,
    subtitle: o.subtitle,
    accent: o.accent,
    data: { nodes: o.nodes, caption: o.caption },
  };
}

interface CompareOpts {
  seed: string;
  alt: string;
  title: string;
  leftLabel: string;
  rightLabel: string;
  caption?: string;
  accent?: string;
  aspect?: number;
}

function compare(o: CompareOpts): MediaItem {
  return {
    kind: 'ui_compare',
    seed: o.seed,
    aspect: o.aspect ?? 1.58,
    alt: o.alt,
    title: o.title,
    accent: o.accent,
    data: { leftLabel: o.leftLabel, rightLabel: o.rightLabel, caption: o.caption },
  };
}

interface ArtOpts {
  seed: string;
  alt: string;
  title?: string;
  subtitle?: string;
  caption?: string;
  accent?: string;
  aspect?: number;
}

function art(o: ArtOpts): MediaItem {
  return {
    kind: 'editorial_art',
    seed: o.seed,
    aspect: o.aspect ?? 1.25,
    alt: o.alt,
    title: o.title,
    subtitle: o.subtitle,
    accent: o.accent,
    data: { caption: o.caption },
  };
}

interface MetricOpts {
  seed: string;
  alt: string;
  title: string;
  subtitle?: string;
  value: number;
  unit?: string;
  accent?: string;
  caption?: string;
  aspect?: number;
}

function metric(o: MetricOpts): MediaItem {
  return {
    kind: 'metric_card',
    seed: o.seed,
    aspect: o.aspect ?? 1.5,
    alt: o.alt,
    title: o.title,
    subtitle: o.subtitle,
    accent: o.accent,
    data: {
      // One value: the renderer prints the number and synthesises a sparkline.
      values: [o.value],
      unit: o.unit,
      caption: o.caption,
    },
  };
}

// ---------------------------------------------------------------- the corpus

export const SEED_POSTS: SeedPost[] = [
  // ------------------------------------------------------------------ ai
  P({
    key: 'ai-eval-config-slide',
    handle: 'draselmour',
    age: 34,
    topics: ['ai'],
    heat: 1.42,
    content: `asked a lab for the eval config and got a slide. the slide says "rigorous" twice, "temperature" zero times, and has a footnote that says "internal".`,
  }),
  P({
    key: 'ai-six-versions',
    handle: 'draselmour',
    age: 300,
    topics: ['ai'],
    heat: 1.25,
    content: `six versions of the same model, same suite, same week. the error bars are the product, not the noise.`,
    media: [
      line({
        seed: 'eval-versions',
        alt: 'Line chart of accuracy across six model versions, ranging 68.1 to 74.1 percent against a flat 72 percent human baseline.',
        title: 'same suite, six versions',
        subtitle: 'accuracy, 1,200-item eval',
        labels: ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'],
        values: [68.1, 71.4, 70.2, 73.9, 72.8, 74.1],
        secondary: [72, 72, 72, 72, 72, 72],
        unit: '%',
        caption: 'human baseline is 72. temperature 0 throughout.',
      }),
    ],
  }),
  P({
    key: 'ai-kv-cache-code',
    handle: 'tokenvandal',
    age: 95,
    topics: ['ai'],
    heat: 1.85,
    content: `the fix is nine lines. the investigation was three weeks and one extremely rude profiler screenshot.`,
    code: {
      language: 'python',
      filename: 'serve/kv_cache.py',
      code: [
        'def quantize_cache(kv: torch.Tensor, scale: float = 0.5) -> torch.Tensor:',
        '    # only the cache. never the weights. ask me why.',
        '    q = (kv / scale).round().clamp(-128, 127)',
        '    return q * scale',
      ].join('\n'),
      highlightLines: [2, 3],
    },
  }),
  P({
    key: 'ai-serving-costs',
    handle: 'tokenvandal',
    age: 700,
    topics: ['ai', 'engineering'],
    heat: 1.05,
    content: `cost per million output tokens, same weights, three serving stacks. the spread is not a rounding error, it is a hiring decision.`,
    media: [
      bar({
        seed: 'serving-cost',
        alt: 'Bar chart comparing three serving stacks at 1.42, 2.08 and 3.10 dollars per million output tokens.',
        title: 'cost per 1M output tokens',
        subtitle: 'dollars per 1M tokens, same weights',
        labels: ['stack A', 'stack B', 'stack C'],
        values: [1.42, 2.08, 3.1],
        caption: 'stack C is the one in the benchmark post.',
      }),
    ],
  }),
  P({
    key: 'ai-agent-while-loop',
    handle: 'grainofsalts',
    age: 48,
    topics: ['ai'],
    heat: 2.15,
    content: `every company now ships an "agent" that is a while loop with a credit card, and the demo is always a calendar invite. genuinely the most expensive way to discover your model cannot count.`,
  }),
  P({
    key: 'ai-grainofsalts-essay',
    handle: 'grainofsalts',
    age: 260,
    topics: ['ai'],
    heat: 1.45,
    content: `wrote the long version of the thing i keep saying in replies: the gap between the demo and the shipped product is not a capability gap, it is a review process nobody wants to staff.`,
    link: {
      url: 'https://grainofsalts.co.uk/posts/the-demo-is-the-easy-part',
      host: 'grainofsalts.co.uk',
      title: 'The demo is the easy part',
      description: 'Sixteen shipped AI features, and what the review process looked like in each one.',
      color: '#C1443C',
    },
  }),
  P({
    key: 'ai-quietcompute-mw',
    handle: 'quietcompute',
    age: 12,
    topics: ['ai', 'engineering'],
    heat: 1.2,
    content: `1% of inference efficiency at current volume is roughly 40MW. that is a substation nobody builds and a headline nobody writes.`,
    media: [
      line({
        seed: 'region-power',
        alt: 'Line chart of one region power draw over a day, peaking at 240 megawatts around midday.',
        title: 'region power draw',
        subtitle: 'one week, one region',
        labels: ['00', '04', '08', '12', '16', '20'],
        values: [212, 198, 221, 240, 236, 214],
        unit: 'MW',
        caption: 'the midday peak is not a coincidence.',
      }),
    ],
  }),
  P({
    key: 'ai-quietcompute-flow',
    handle: 'quietcompute',
    age: 420,
    topics: ['ai', 'engineering'],
    heat: 0.95,
    content: `where the tokens actually go. everyone optimizes box two and nobody looks at box four.`,
    media: [
      arch({
        seed: 'token-flow',
        alt: 'Architecture diagram of four stages from request to token, with the batch queue highlighted.',
        title: 'request to token',
        subtitle: 'one inference path, four waits',
        nodes: ['request', 'batch queue 340ms', 'prefill', 'decode'],
        caption: 'box two is 61% of wall time and has no owner.',
      }),
    ],
  }),
  P({
    key: 'ai-three-documents',
    handle: 'grainofsalts',
    age: 1100,
    topics: ['ai'],
    heat: 1.35,
    content: `there are three safety documents. one is a policy, one is a card, one is a blog post. they describe three different models and only one of them exists. the photograph of a wall in the deck is doing a lot of work here and honestly it is earning it.`,
  }),
  P({
    key: 'ai-flight-demo',
    handle: 'quietcompute',
    age: 60,
    topics: ['ai'],
    heat: 1.7,
    content: `saw a demo where the agent booked a flight. it booked the same flight 14 times. the demo was 40 seconds and the invoice was 3,100 dollars. the applause was real.`,
  }),
  P({
    key: 'ai-boring-fix',
    handle: 'draselmour',
    age: 2100,
    topics: ['ai'],
    heat: 2.45,
    resurfaced: true,
    content: `the boring fix is a held-out set drawn from after the training cutoff, sampled from the thing you actually ship. it costs one afternoon and it embarrasses everyone in the room. that is why nobody does it.`,
  }),

  // --------------------------------------------------------- engineering
  P({
    key: 'eng-idempotency',
    handle: 'nullcheck',
    age: 22,
    topics: ['engineering'],
    heat: 1.65,
    content: `the processor retried the same charge nine times because our idempotency key was Date.now(). it's fine, it's idempotent.`,
    code: {
      language: 'typescript',
      filename: 'api/charge.ts',
      code: [
        'const charge = await processor.charge({',
        '  amount,',
        '  currency,',
        '  idempotencyKey: Date.now(),',
        '});',
      ].join('\n'),
      highlightLines: [4],
    },
  }),
  P({
    key: 'eng-ask-dave',
    handle: 'slowquery',
    age: 65,
    topics: ['engineering'],
    heat: 1.9,
    content: `found a comment that says "do not remove, ask Dave." Dave left in 2019. the comment is load-bearing. everything is load-bearing.`,
    code: {
      language: 'typescript',
      filename: 'billing/reconcile.ts',
      code: [
        '// do not remove, ask Dave',
        'if (tx.settled_at && tx.settled_at < tx.created_at) {',
        "  tx.refund_reason = 'duplicate_settlement';",
        '  await ledger.reverse(tx, { partial: false });',
        '}',
      ].join('\n'),
      highlightLines: [1],
    },
  }),
  P({
    key: 'eng-index-tax',
    handle: 'slowquery',
    age: 240,
    topics: ['engineering'],
    heat: 1.4,
    content: `eleven indexes on a table with 40,000 rows. every insert pays for all of them, and the planner picked the one that made the query slower. here is the write latency before and after index nine.`,
    media: [
      bar({
        seed: 'index-write-latency',
        alt: 'Bar chart of insert p99 latency rising from 4 to 31 milliseconds as index count grows from 1 to 11.',
        title: 'insert p99 by index count',
        subtitle: '40k-row table, single writer',
        labels: ['1', '3', '5', '7', '9', '11'],
        values: [4, 6, 9, 14, 22, 31],
        unit: 'ms',
        caption: 'index nine is the one nobody can name.',
      }),
    ],
  }),
  P({
    key: 'eng-what-actually-happens',
    handle: 'slowquery',
    age: 900,
    topics: ['engineering'],
    heat: 1.2,
    content: `here's what actually happens when you add an index. the write path gets a second structure to maintain, the planner gets a new option it may not choose well, and the vacuum gets more work. none of these are reasons not to add it. they are reasons to measure.`,
  }),
  P({
    key: 'eng-degraded-performance',
    handle: 'bigredbutton',
    age: 8,
    topics: ['engineering'],
    heat: 1.45,
    content: `status page said "degraded performance". we were down. i have opinions about the word degraded and most of them are about who wrote it.`,
  }),
  P({
    key: 'eng-alert-path',
    handle: 'bigredbutton',
    age: 150,
    topics: ['engineering'],
    heat: 1.7,
    content: `the alert path at 03:14. four hops, one of which is a person asleep in a different timezone.`,
    media: [
      arch({
        seed: 'alert-path',
        alt: 'Architecture diagram of an alert travelling from a metric threshold through a routing rule to one phone.',
        title: 'one alert, four hops',
        subtitle: '03:14, latency budget',
        nodes: ['metric', 'threshold', 'router', 'one phone'],
        caption: 'the fourth hop is the only one that can act.',
      }),
    ],
  }),
  P({
    key: 'eng-select-star-blob',
    handle: 'nullcheck',
    age: 400,
    topics: ['engineering'],
    heat: 1.3,
    content: `someone wrote SELECT * in a hot path and someone else added a 2MB blob column. the query is fine. the query has always been fine. the network is now the database.`,
  }),
  P({
    key: 'eng-p50-lie',
    handle: 'quietcompute',
    age: 200,
    topics: ['engineering'],
    heat: 1.0,
    content: `p50 latency is a lie told by a histogram with three buckets.`,
    media: [
      metric({
        seed: 'p99-card',
        alt: 'Metric card showing p99 latency of 2,180 milliseconds against a p50 of 180 milliseconds.',
        title: 'p50 180ms',
        subtitle: 'p99 2,180ms',
        value: 2180,
        unit: 'ms',
        caption: 'the gap is the product.',
      }),
    ],
  }),
  P({
    key: 'eng-retry-wrapper',
    handle: 'nullcheck',
    age: 1200,
    topics: ['engineering'],
    heat: 0.9,
    content: `reviewed a PR that added a retry wrapper around an endpoint that retries. we are now four layers of optimism deep and the error message is "unknown".`,
  }),
  P({
    key: 'eng-index-you-didnt-need',
    handle: 'slowquery',
    age: 2600,
    topics: ['engineering'],
    heat: 1.55,
    resurfaced: true,
    content: `the index you didn't need is a tax you pay on every write, forever, in a currency nobody looks at until the disk is full.`,
  }),
  P({
    key: 'eng-its-quiet',
    handle: 'bigredbutton',
    age: 1800,
    topics: ['engineering'],
    heat: 1.1,
    content: `on-call handover, verbatim: "it's quiet". the person who said it is now on a plane and the alert just fired.`,
  }),
  P({
    key: 'eng-seq-scan',
    handle: 'slowquery',
    age: 780,
    topics: ['engineering'],
    heat: 1.0,
    content: `the plan says "use temp b-tree for order by". that is the database telling you, politely, that your index does not match your sort.`,
    code: {
      language: 'sql',
      filename: 'queries/orders.sql',
      code: [
        'EXPLAIN QUERY PLAN',
        'SELECT id, total FROM orders',
        'WHERE customer_id = ? AND created_at > ?',
        'ORDER BY created_at DESC',
        'LIMIT 50;',
        '-- SCAN orders USING INDEX ix_orders_created',
        '-- USE TEMP B-TREE FOR ORDER BY',
      ].join('\n'),
      highlightLines: [6, 7],
    },
  }),
  // --------------------------------------------------------------- design
  P({
    key: 'design-three-es',
    handle: 'opticallycorrect',
    age: 40,
    topics: ['design'],
    heat: 2.05,
    content: `this logo has three different "e" shapes and none of them are the font's "e". someone drew it by hand in Figma, nobody checked, and now it's on 40,000 shipping boxes. I checked. I always check. this is my curse.`,
    media: [
      compare({
        seed: 'three-es',
        alt: 'Side-by-side comparison of the typeface lowercase e against three hand-drawn variants with different apertures.',
        title: 'the e, and the three impostors',
        leftLabel: 'the font',
        rightLabel: 'the boxes',
        caption: 'measured at 6 units on a 40mm cap height.',
      }),
    ],
  }),
  P({
    key: 'design-47-toggles',
    handle: 'gridcrimes',
    age: 15,
    topics: ['design'],
    heat: 1.9,
    content: `47 toggles. 3 matter. one is "enable beta features" and it does nothing, i tested it, twice.`,
    media: [
      compare({
        seed: 'settings-47',
        alt: 'Before and after wireframes of a settings page collapsing from a long list of toggles into nine grouped rows.',
        title: 'settings: before, after',
        leftLabel: 'before',
        rightLabel: 'after',
        caption: 'same feature set. the deletions are the redesign.',
      }),
    ],
  }),
  P({
    key: 'design-160ms',
    handle: 'motionperson',
    age: 6,
    topics: ['design'],
    heat: 0.9,
    content: `160ms. slight overshoot. now it feels expensive.`,
  }),
  P({
    key: 'design-perceived-speed',
    handle: 'motionperson',
    age: 300,
    topics: ['design'],
    heat: 0.65,
    content: `perceived speed is not duration. past 240ms people start reading the UI as "thinking". below 120ms it reads as "instant" and nobody trusts it.`,
    media: [
      line({
        seed: 'perceived-speed',
        alt: 'Line chart of perceived responsiveness score against animation duration from 80 to 400 milliseconds.',
        title: 'perceived speed by duration',
        subtitle: 'n=64, same interaction',
        labels: ['80', '120', '160', '200', '240', '320'],
        values: [72, 88, 94, 86, 71, 48],
        unit: 'ms',
        caption: 'the peak is narrower than anyone budgets for.',
      }),
    ],
  }),
  P({
    key: 'design-prime-apostrophe',
    handle: 'opticallycorrect',
    age: 180,
    topics: ['design'],
    heat: 1.4,
    content: `the apostrophe on your pricing page is a prime. it is not a quote mark, it is a minute of arc. the font has the right one, it is one keystroke away, and i will be thinking about this at 2am.`,
  }),
  P({
    key: 'design-onboarding-11',
    handle: 'tasteandtype',
    age: 55,
    topics: ['design', 'startups'],
    heat: 1.3,
    content: `the review found: your onboarding is 11 steps and 4 of them ask for the same information in different words. one of them asks for a company size twice.`,
  }),
  P({
    key: 'design-deletion-essay',
    handle: 'tasteandtype',
    age: 480,
    topics: ['design', 'startups'],
    heat: 1.1,
    content: `wrote up the deletion exercise we run with portfolio companies. it takes 90 minutes and the founders hate it for 70 of them.`,
    link: {
      url: 'https://junepark.design/notes/deletion-exercise',
      host: 'junepark.design',
      title: 'The deletion exercise',
      description: 'Ninety minutes, one whiteboard, and the feature nobody defends out loud.',
      color: '#2D5BFF',
    },
  }),
  P({
    key: 'design-shipping-box-spur',
    handle: 'opticallycorrect',
    age: 2200,
    topics: ['design'],
    heat: 2.6,
    resurfaced: true,
    content: `i photographed a shipping box in a supermarket because the "a" in the logo has a spur that exists in no weight of that typeface. i stood there for four minutes. my partner left. i am fine.`,
  }),
  P({
    key: 'design-checkout-compare',
    handle: 'tasteandtype',
    age: 1400,
    topics: ['design', 'startups'],
    heat: 0.95,
    content: `checkout, before and after. nothing was added. seven fields became three and the button stopped saying "continue".`,
    media: [
      compare({
        seed: 'checkout',
        alt: 'Before and after checkout wireframes: seven fields reduced to three, with the primary button relabelled.',
        title: 'checkout',
        leftLabel: 'before',
        rightLabel: 'after',
        caption: 'completion +11% over two weeks, same traffic.',
      }),
    ],
  }),
  P({
    key: 'design-motion-code',
    handle: 'motionperson',
    age: 340,
    topics: ['design'],
    heat: 0.75,
    content: `the whole easing curve is four numbers. the fourth one is the one people feel and nobody writes down.`,
    code: {
      language: 'typescript',
      filename: 'motion/ease.ts',
      code: [
        'export const settle = (ms = 160) => ({',
        '  duration: ms,',
        "  easing: 'cubic-bezier(0.22, 1.12, 0.36, 1)',",
        '  // 1.12 is the overshoot. remove it and the panel feels cheap.',
        '});',
      ].join('\n'),
      highlightLines: [3],
    },
  }),

  // ------------------------------------------------------------- startups
  P({
    key: 'su-support-tickets',
    handle: 'warmintro',
    age: 25,
    topics: ['startups'],
    heat: 1.2,
    content: `41k MRR. 3 people. i still answer every support ticket myself because i am the only one who knows what the error means, and the error means "the customer typed a comma".`,
  }),
  P({
    key: 'su-grew-400',
    handle: 'warmintro',
    age: 660,
    topics: ['startups'],
    heat: 1.1,
    content: `we grew 400% this year.`,
    media: [
      bar({
        seed: 'mrr-2025',
        alt: 'Bar chart of MRR rising from 8.2 to 41 thousand dollars across 2025.',
        title: 'MRR, 2025',
        subtitle: 'thousands, self-reported',
        labels: ['Jan', 'Apr', 'Jul', 'Oct', 'Dec'],
        values: [8.2, 14.1, 22.6, 29.4, 41],
        caption: 'December includes one annual prepayment.',
      }),
    ],
    note: {
      body: `MRR rose from 8.2k to 41k (5x), not 400% on a like-for-like base. 22k of the December figure is a single annual prepayment; the chart plots MRR, not cash collected.`,
      sources: [
        { label: 'Maya Besson, MRR chart', url: 'https://mayabesson.fr/mrr' },
        { label: 'Stripe export, Dec 2025', url: 'https://mayabesson.fr/notes/annual-prepay' },
      ],
      helpfulCount: 2140,
    },
  }),
  P({
    key: 'su-round-is-slow',
    handle: 'dilutive',
    age: 35,
    topics: ['startups'],
    heat: 1.45,
    content: `the honest answer is your round is slow because your best customer is also your biggest risk and you described them in the deck as "a partnership".`,
  }),
  P({
    key: 'su-why-now-slide',
    handle: 'dilutive',
    age: 500,
    topics: ['startups'],
    heat: 1.2,
    content: `every deck has a slide called "why now". nine out of ten answer a question about the market that nobody asked. the tenth answers "because the incumbent raised prices".`,
  }),
  P({
    key: 'su-nine-products',
    handle: 'ramen_profitable',
    age: 12,
    topics: ['startups'],
    heat: 1.15,
    content: `9 products. 2 alive. 1 profitable. the profitable one is a cron job that emails me a picture of my cat every morning and 400 people pay for the same thing with their own cats.`,
  }),
  P({
    key: 'su-metric-card',
    handle: 'ramen_profitable',
    age: 340,
    topics: ['startups'],
    heat: 0.9,
    content: `the dashboard, unedited.`,
    media: [
      metric({
        seed: 'nine-products',
        alt: 'Metric card showing nine products shipped, two still alive, one profitable.',
        title: '9 shipped',
        subtitle: '2 alive, 1 profitable',
        value: 9,
        unit: '',
        caption: 'the profitable one is a cron job.',
      }),
    ],
  }),
  P({
    key: 'su-the-team',
    handle: 'warmintro',
    age: 900,
    topics: ['startups'],
    heat: 0.85,
    content: `a customer called us "the team" in an email. we are three people. "the team" is two of them and me.`,
  }),
  P({
    key: 'su-what-to-add',
    handle: 'tasteandtype',
    age: 130,
    topics: ['startups', 'design'],
    heat: 1.25,
    content: `founders ask what to add. the answer is almost always one sentence, on the page, in the customer's words, explaining what the product is. it takes longer than a feature.`,
  }),
  P({
    key: 'su-seed-pricing-essay',
    handle: 'dilutive',
    age: 1500,
    topics: ['startups', 'markets'],
    heat: 1.3,
    content: `wrote down the pricing maths i use and the two places it breaks. the second one is where most seed rounds get repriced in a week.`,
    link: {
      url: 'https://samochieng.com/notes/seed-pricing-maths',
      host: 'samochieng.com',
      title: 'Seed pricing maths, and where it breaks',
      description: 'Two worked examples, one of which is the reason your round moved.',
      color: '#E8B84B',
    },
  }),
  P({
    key: 'su-price-increase',
    handle: 'warmintro',
    age: 2400,
    topics: ['startups'],
    heat: 1.6,
    resurfaced: true,
    content: `i raised prices 30% and lost 2 of 61 customers. i spent four months afraid of a Tuesday afternoon.`,
  }),
  P({
    key: 'su-changelog-ratio',
    handle: 'ramen_profitable',
    age: 1100,
    topics: ['startups'],
    heat: 0.7,
    content: `shipped a feature in 40 minutes. spent three hours writing the changelog. this is the ratio nobody warns you about.`,
  }),
  P({
    key: 'su-deleted-decision',
    handle: 'tasteandtype',
    age: 2600,
    topics: ['startups', 'design'],
    heat: 1.0,
    content: `the best decision in your app is the thing you deleted. i have never once heard a founder regret a deletion, and i have heard a lot of founders regret an addition.`,
  }),
  P({
    key: 'su-lp-edge',
    handle: 'dilutive',
    age: 3000,
    topics: ['startups'],
    heat: 1.1,
    content: `an LP asked what our edge is. i said we answer emails. that's it. that's the fund.`,
  }),

  P({
    key: 'ai-eval-harness-code',
    handle: 'draselmour',
    age: 40,
    topics: ['ai'],
    heat: 1.25,
    content: `the harness is twelve lines. the twelve lines are why the number is wrong.`,
    code: {
      language: 'python',
      filename: 'evals/run_suite.py',
      code: [
        'def run_suite(model, suite):',
        '    results = [model.answer(item) for item in suite]',
        '    # the grader has never seen a wrong answer it liked',
        '    return sum(g.score(r) for r, g in zip(results, suite.graders)) / len(suite)',
      ].join('\n'),
      highlightLines: [3],
    },
  }),
  P({
    key: 'eng-alert-code',
    handle: 'bigredbutton',
    age: 90,
    topics: ['engineering'],
    heat: 1.15,
    content: `the alert is correct. the routing is one line and the line is the incident.`,
    code: {
      language: 'typescript',
      filename: 'alerts/latency.ts',
      code: [
        'export const p99Budget = alert({',
        "  expr: 'histogram_quantile(0.99, http_duration_bucket)',",
        '  threshold: 40,',
        "  runbook: 'docs/runbooks/latency.md',",
        '  // fires correctly. routes to one phone. that is the bug.',
        '});',
      ].join('\n'),
      highlightLines: [6],
    },
  }),
  P({
    key: 'eng-thermals-code',
    handle: 'quietcompute',
    age: 260,
    topics: ['ai', 'engineering'],
    heat: 1.0,
    content: `idle draw is 41% of peak. every capacity model i have reviewed starts at 70% and calls it conservative.`,
    code: {
      language: 'rust',
      filename: 'bench/thermals.rs',
      code: [
        'fn watts_at(util: f64) -> f64 {',
        '    // idle draw is 41% of peak. nobody puts that in the slide.',
        '    0.41 + 0.59 * util.powf(0.72)',
        '}',
      ].join('\n'),
      highlightLines: [3],
    },
  }),
  P({
    key: 'design-settings-css',
    handle: 'gridcrimes',
    age: 110,
    topics: ['design'],
    heat: 1.35,
    content: `the settings page is a 47-row list rendered by one rule. the rule never wraps and nobody has ever asked it to.`,
    code: {
      language: 'css',
      filename: 'settings.css',
      code: [
        '.settings-grid {',
        '  display: grid;',
        '  grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr));',
        '  row-gap: 0.25rem;      /* 47 toggles, one column */',
        '  column-gap: 2rem;',
        '}',
      ].join('\n'),
      highlightLines: [4],
    },
  }),
  P({
    key: 'design-type-css',
    handle: 'opticallycorrect',
    age: 250,
    topics: ['design'],
    heat: 1.2,
    content: `four lines of CSS that fix the apostrophe, the ligatures and the widow. the widow is the one that changes the page.`,
    code: {
      language: 'css',
      filename: 'type.css',
      code: [
        '.prose {',
        '  font-kerning: normal;',
        "  font-feature-settings: 'liga' 1, 'calt' 1, 'ss02' 1;",
        '  text-wrap: pretty;',
        '  hanging-punctuation: first last;',
        '}',
      ].join('\n'),
      highlightLines: [3, 5],
    },
  }),
  P({
    key: 'su-mrr-sql',
    handle: 'warmintro',
    age: 430,
    topics: ['startups'],
    heat: 0.95,
    content: `the MRR query excludes annual prepay and it took three arguments to get there. the number in the deck does not exclude it.`,
    code: {
      language: 'sql',
      filename: 'analytics/mrr.sql',
      code: [
        "SELECT date_trunc('month', paid_at) AS month,",
        "       sum(amount) FILTER (WHERE plan <> 'annual_prepay') AS mrr",
        'FROM invoices',
        "WHERE status = 'paid'",
        'GROUP BY 1 ORDER BY 1;',
      ].join('\n'),
      highlightLines: [2],
    },
  }),
  P({
    key: 'cult-hinge-essay',
    handle: 'thirdactproblem',
    age: 700,
    topics: ['culture'],
    heat: 1.1,
    content: `wrote about the hinge, the false resolution, and the four minutes that decide whether a film survives its own ending.`,
    link: {
      url: 'https://mubi.com/en/notebook/posts/the-hinge-and-the-false-resolution',
      host: 'mubi.com',
      title: 'The hinge and the false resolution',
      description: 'Four minutes decide whether a film survives its own ending.',
      color: '#7C2D12',
    },
  }),
  P({
    key: 'mk-bis-quarterly',
    handle: 'basispoints',
    age: 400,
    topics: ['markets'],
    heat: 1.0,
    content: `the BIS quarterly has the only chart of the quarter that is not a forecast. page 22, the funding panel.`,
    link: {
      url: 'https://www.bis.org/publ/qtrpdf/r_qt2403.htm',
      host: 'bis.org',
      title: 'BIS Quarterly Review, Q1',
      description: 'The funding panel on page 22 is the one chart in it that is not a forecast.',
      color: '#374151',
    },
  }),
  P({
    key: 'city-1974-map',
    handle: 'transitmapghost',
    age: 1000,
    topics: ['cities'],
    heat: 0.85,
    content: `the 1974 map is better than the current one and it is not close. the interchange is a shape, not a dot.`,
    link: {
      url: 'https://transitmapghost.kr/archive/seoul-1974',
      host: 'transitmapghost.kr',
      title: 'Seoul, 1974',
      description: 'A scanned system map where every interchange is drawn as a shape.',
      color: '#155E75',
    },
  }),
  P({
    key: 'sp-day-four-essay',
    handle: 'followon',
    age: 650,
    topics: ['sports'],
    heat: 1.0,
    content: `wrote 2,000 words about a session where nothing happened, which is the hardest assignment in sportswriting and the only one i want.`,
    link: {
      url: 'https://www.thecricketmonthly.com/story/day-four-session-two',
      host: 'thecricketmonthly.com',
      title: 'Day four, session two',
      description: 'Eighty-eight runs, one chance, and the light going flat at 3pm.',
      color: '#B91C1C',
    },
  }),
  P({
    key: 'cult-wall-text-essay',
    handle: 'museumfatigue',
    age: 1300,
    topics: ['culture'],
    heat: 0.9,
    content: `wrote about wall text as a genre, and the specific sentence that made me stop reading labels for a year.`,
    link: {
      url: 'https://www.e-flux.com/journal/12/wall-text-as-a-genre',
      host: 'e-flux.com',
      title: 'Wall text as a genre',
      description: 'The label is a form with its own conventions, and most of them are evasions.',
      color: '#9A3412',
    },
  }),
  P({
    key: 'design-spur-specimen',
    handle: 'opticallycorrect',
    age: 800,
    topics: ['design'],
    heat: 0.95,
    content: `a specimen where the designer explains the spur in four paragraphs. it is the best thing i read this month and it is about 6 units.`,
    link: {
      url: 'https://klim.co.nz/blog/the-spur',
      host: 'klim.co.nz',
      title: 'The spur',
      description: 'Why one terminal detail survives five weights and a variable axis.',
      color: '#9A3412',
    },
  }),
  // -------------------------------------------------- the signed-in user
  P({
    key: 'alex-fonts-settings',
    handle: 'alex',
    age: 62,
    topics: ['design', 'humor'],
    heat: 1.1,
    content: `spent 40 minutes choosing between two fonts for a settings page i have not designed yet.`,
  }),
  P({
    key: 'alex-delete-to-learn',
    handle: 'alex',
    age: 420,
    topics: ['engineering'],
    heat: 1.3,
    content: `the fastest way to learn a system is to try to delete something from it. the second fastest is to try to charge someone money with it.`,
  }),
  P({
    key: 'alex-summarize-doc',
    handle: 'alex',
    age: 180,
    topics: ['ai'],
    heat: 1.5,
    content: `asked a model to summarize a 40-page doc. it gave me five bullets. two of them were the same bullet, and one was the doc's own table of contents.`,
  }),
  // -------------------------------------------------------------- science
  P({
    key: 'sci-ash-band',
    handle: 'deepfieldnotes',
    age: 30,
    topics: ['science'],
    heat: 1.35,
    content: `a 4cm band of ash, 11 metres down, in a lake nobody had sampled since 1998. that band is the most useful thing in the core and it is the only thing we did not come for.`,
    media: [
      art({
        seed: 'lake-core',
        alt: 'Editorial illustration of a sediment core with a thin pale ash layer near the middle.',
        title: 'core SL-14',
        subtitle: '11.2m, 4cm ash',
        caption: 'Lake Singkarak, 2024. the ash is the pale line.',
        aspect: 1.3,
      }),
    ],
  }),
  P({
    key: 'sci-jwst-older',
    handle: 'perijove',
    age: 20,
    topics: ['science'],
    heat: 1.85,
    content: `JWST found a galaxy OLDER THAN THE UNIVERSE and i need everyone to sit down for a second. ok so the instrument is NIRSpec, the redshift is 14.32, and the light left about 290 million years after the big bang.`,
    note: {
      body: `Measured at z = 14.32, roughly 290 million years after the Big Bang. No galaxy older than the universe has been observed; the framing came from a misread error bar in a 2023 preprint that circulated without its caption.`,
      sources: [
        { label: 'Carniani et al., 2024 (arXiv)', url: 'https://arxiv.org/abs/2405.18485' },
        { label: 'STScI press release', url: 'https://science.nasa.gov/missions/webb/' },
      ],
      helpfulCount: 6420,
    },
  }),
  P({
    key: 'sci-europa-crescent',
    handle: 'perijove',
    age: 240,
    topics: ['science'],
    heat: 1.5,
    content: `Europa, from 1,400km, with the terminator doing the lighting for free. the brown stuff is salt. the smooth stuff is ice that has been resurfaced recently enough that the craters have not had time to arrive.`,
    media: [
      art({
        seed: 'europa-crescent',
        alt: 'Editorial illustration of Europa as a crescent, with linear fractures across the lit limb.',
        title: 'Europa',
        subtitle: 'perijove 41',
        caption: 'false colour. the fractures are real, the saturation is not.',
        aspect: 1.4,
      }),
    ],
  }),
  P({
    key: 'sci-21-angstrom',
    handle: 'allostery',
    age: 70,
    topics: ['science'],
    heat: 1.1,
    content: `2.1 Å. four years. one picture.`,
    media: [
      metric({
        seed: 'resolution-card',
        alt: 'Metric card showing 2.1 angstrom resolution and a 0.9 angstrom improvement over the previous structure.',
        title: '2.1 Å',
        subtitle: 'ligand-bound, 4 years',
        value: 2.1,
        unit: 'Å',
        caption: 'four years bought 0.9 Å of resolution.',
      }),
    ],
  }),
  P({
    key: 'sci-first-structure',
    handle: 'allostery',
    age: 700,
    topics: ['science'],
    heat: 0.9,
    content: `first structure of its kind, at 2.1 Å. one ligand, one very tired beamline, and a crystal that took eleven months to grow.`,
    note: {
      body: `The 2.1 Å ligand-bound structure is the highest resolution of this fold to date. A 2019 cryo-EM structure of the same fold at 3.4 Å is already in the PDB (6QTP); the contribution here is resolution and the bound state, not the first structure.`,
      sources: [
        { label: 'PDB 6QTP', url: 'https://www.rcsb.org/structure/6QTP' },
        { label: 'Nwosu et al., 2026', url: 'https://doi.org/10.1101/2026.01.14.522110' },
      ],
      helpfulCount: 486,
    },
  }),
  P({
    key: 'sci-three-continents',
    handle: 'deepfieldnotes',
    age: 400,
    topics: ['science'],
    heat: 1.0,
    content: `the same ash turns up in India and in Malawi. three continents, one eruption, and a volume estimate that has grown every year since 2019 because the tephra keeps being found further away.`,
  }),
  P({
    key: 'sci-ice-thickness',
    handle: 'perijove',
    age: 900,
    topics: ['science'],
    heat: 1.2,
    content: `everyone quotes a single number for the ice shell. here are five published numbers. they disagree by a factor of four and two of them are from the same instrument.`,
    media: [
      bar({
        seed: 'ice-thickness',
        alt: 'Bar chart of five published estimates of Europa ice shell thickness, ranging 3 to 27 kilometres.',
        title: 'ice shell thickness, published',
        subtitle: 'five estimates, 2016–2025',
        labels: ['2016', '2018', '2021', '2023', '2025'],
        values: [3.2, 8.5, 15, 27, 11],
        unit: 'km',
        caption: 'same moon. same data, mostly.',
      }),
    ],
  }),
  P({
    key: 'sci-crystal-video',
    handle: 'allostery',
    age: 1500,
    topics: ['science'],
    heat: 0.8,
    content: `the crystal took eleven months to grow and four seconds to destroy. i have the video. i watch it when i need to feel something.`,
  }),
  P({
    key: 'sci-paper-link',
    handle: 'deepfieldnotes',
    age: 1200,
    topics: ['science'],
    heat: 0.9,
    content: `paper is out. 74,000 years, three countries, and a figure that took a colleague two years to make legible.`,
    link: {
      url: 'https://www.nature.com/articles/s41586-026-0412-7',
      host: 'nature.com',
      title: 'A 74,000-year tephra isochron across three continents',
      description: 'Ash from a single eruption in Sumatra appears in lake cores from India and Malawi.',
      color: '#2D6A4F',
    },
  }),
  P({
    key: 'sci-ruler',
    handle: 'perijove',
    age: 2100,
    topics: ['science'],
    heat: 1.65,
    resurfaced: true,
    content: `the instrument is a ruler. we spent 480 million dollars on a ruler. it is the best ruler anyone has ever built and it is currently 700 million kilometres away, pointed at a moon the size of our moon.`,
  }),
  P({
    key: 'sci-reviewer-data',
    handle: 'deepfieldnotes',
    age: 2600,
    topics: ['science'],
    heat: 0.7,
    content: `a reviewer asked for more data. the data is a lake. we have the lake.`,
  }),
  P({
    key: 'sci-plumes',
    handle: 'perijove',
    age: 60,
    topics: ['science'],
    heat: 1.05,
    content: `ok so the plumes are real, the salt is real, and the thickness is still a guess with a press release attached. two out of three is a good year.`,
  }),
  P({
    key: 'sci-four-years-failure',
    handle: 'allostery',
    age: 3200,
    topics: ['science'],
    heat: 0.6,
    content: `structural biology is four years of failure and one afternoon of not failing. the afternoon is not the interesting part.`,
  }),

  // -------------------------------------------------------------- culture
  P({
    key: 'cult-third-act-idea',
    handle: 'thirdactproblem',
    age: 26,
    topics: ['culture'],
    heat: 2.1,
    content: `the third act fails because the first two were about a person and the third is about an idea. people are interesting. ideas are a memo.`,
  }),
  P({
    key: 'cult-runtime-chart',
    handle: 'thirdactproblem',
    age: 200,
    topics: ['culture'],
    heat: 1.5,
    content: `act three, by runtime. the drop is not subtle and it is not about the script.`,
    media: [
      bar({
        seed: 'act-three-runtime',
        alt: 'Bar chart of average third-act score falling from 78 to 52 as runtime grows from 2h05 to 2h50.',
        title: 'act three, by runtime',
        subtitle: 'score, n=310 films, 2015–2025',
        labels: ['2h05', '2h20', '2h35', '2h50'],
        values: [78, 71, 64, 52],
        caption: 'every one of them had a script supervisor.',
      }),
    ],
  }),
  P({
    key: 'cult-bside-rain',
    handle: 'b_side_archivist',
    age: 45,
    topics: ['culture'],
    heat: 1.35,
    content: `the b-side was where a band admitted they had a second idea. "Rain" is a b-side. "Revolution" is a b-side. the format forced a decision that the album never had to make.`,
  }),
  P({
    key: 'cult-sleeve',
    handle: 'b_side_archivist',
    age: 350,
    topics: ['culture'],
    heat: 1.1,
    content: `sleeve design, 1971. the printer's mark is still visible in the bottom left corner because nobody at the label thought anyone would look. forty thousand people have looked.`,
    media: [
      art({
        seed: 'sleeve-1971',
        alt: 'Editorial illustration of a worn record sleeve with a small printer mark in the corner.',
        title: 'sleeve, 1971',
        subtitle: 'printer mark, bottom left',
        caption: 'the mark is 4mm. it is the best thing on the cover.',
        aspect: 1.0,
      }),
    ],
  }),
  P({
    key: 'cult-wall-text-chair',
    handle: 'museumfatigue',
    age: 18,
    topics: ['culture'],
    heat: 1.4,
    content: `the wall text says the work "interrogates the tension between". the work is a chair. it's a good chair. i'd like to hear about the chair.`,
  }),
  P({
    key: 'cult-label-date',
    handle: 'museumfatigue',
    age: 600,
    topics: ['culture'],
    heat: 1.0,
    content: `spent 40 minutes in a room with one painting and 38 people photographing the label. the label had the wrong date on it. nobody in the room had read it and everyone had a photo of it.`,
  }),
  P({
    key: 'cult-subtitle-compare',
    handle: 'subtitle_drift',
    age: 80,
    topics: ['culture'],
    heat: 1.6,
    content: `the line is "te dejo, pero no me voy". the literal version is a sentence. the shipped version is a shrug. the shrug is correct and it costs you the word "pero".`,
    media: [
      compare({
        seed: 'subtitle-line',
        alt: 'Before and after subtitle frames: a literal two-line translation against the shorter shipped version.',
        title: 'one line, two subtitles',
        leftLabel: 'literal',
        rightLabel: 'shipped',
        caption: '38 characters. the constraint is not the language.',
      }),
    ],
  }),
  P({
    key: 'cult-had-me-at-hello',
    handle: 'subtitle_drift',
    age: 420,
    topics: ['culture'],
    heat: 1.2,
    content: `"you had me at hello" is untranslatable and every dub does it differently. the Spanish one is better than the English one. i will not be taking questions.`,
  }),
  P({
    key: 'cult-funeral-wedding',
    handle: 'thirdactproblem',
    age: 1300,
    topics: ['culture'],
    heat: 1.7,
    content: `a film that opens with a funeral and ends with a wedding is not about death and love. it is about the two hours in between, and most of them waste it on a montage.`,
  }),
  P({
    key: 'cult-music-essay',
    handle: 'b_side_archivist',
    age: 1600,
    topics: ['culture'],
    heat: 0.9,
    content: `wrote about the 60% of good songs nobody streams, and the three reasons a b-side gets buried. one of them is a scheduling decision made by a man who is now a dentist.`,
    link: {
      url: 'https://bsidearchivist.com/notes/the-sixty-percent',
      host: 'bsidearchivist.com',
      title: 'The sixty percent',
      description: 'B-sides, outtakes, and the songs that lost to a release calendar.',
      color: '#7C2D12',
    },
  }),
  P({
    key: 'cult-the-bench',
    handle: 'museumfatigue',
    age: 2400,
    topics: ['culture', 'cities'],
    heat: 1.5,
    resurfaced: true,
    content: `the best thing in the museum was the bench. i mean that sincerely. someone designed a bench for a room with 40 people in it and got the height right, and 3,000 people a day sit down without noticing they were cared for.`,
  }),
  P({
    key: 'cult-never-cinematic',
    handle: 'thirdactproblem',
    age: 3300,
    topics: ['culture'],
    heat: 1.2,
    content: `never use the word "cinematic" to describe a film. it means you have run out of things to say about the film and have started describing the room.`,
  }),
  // --------------------------------------------------------------- sports
  P({
    key: 'sp-press-timing',
    handle: 'lowblockpoet',
    age: 10,
    topics: ['sports'],
    heat: 2.0,
    content: `the reason the press works isn't intensity. it's that the second line arrives 1.2 seconds before the first line commits, so the pass that looked safe was never safe.`,
    media: [
      arch({
        seed: 'press-timing',
        alt: 'Diagram of a press: first line commits, second line intercepts the outlet pass, third line covers the switch.',
        title: 'the press, in order',
        subtitle: 'first 20 minutes',
        nodes: ['first line commits', 'outlet pass', 'second line arrives', 'switch covered'],
        caption: 'the trap is the second line, not the first.',
      }),
    ],
  }),
  P({
    key: 'sp-usage-efficiency',
    handle: 'pace_and_space',
    age: 16,
    topics: ['sports'],
    heat: 2.3,
    content: `usage and efficiency, same season, 41 players with 500+ minutes. the two best true-shooting numbers belong to the two lowest-usage players, and both of them got there by not shooting.`,
    media: [
      bar({
        seed: 'usage-efficiency',
        alt: 'Bar chart comparing usage rate and true shooting percentage for six players.',
        title: 'true shooting, by usage tier',
        subtitle: '41 players, 500+ minutes',
        labels: ['A', 'B', 'C', 'D', 'E', 'F'],
        values: [66.1, 63.4, 61.8, 59.9, 58.2, 54.1],
        secondary: [17.6, 21.8, 27.4, 19.3, 24.1, 31.2],
        unit: '%',
        caption: 'the two highest bars are the two lowest-usage players.',
      }),
    ],
  }),
  P({
    key: 'sp-day-four',
    handle: 'followon',
    age: 55,
    topics: ['sports'],
    heat: 1.4,
    content: `day 4, session 2. the light goes flat around 3pm and the pitch stops doing anything. 41 overs, 88 runs, one chance, and the chance was a half-volley at short leg that the fielder heard before he saw.`,
  }),
  P({
    key: 'sp-record-claim',
    handle: 'lowblockpoet',
    age: 120,
    topics: ['sports'],
    heat: 1.6,
    content: `no side has ever won this league after losing both fixtures to the champion. that's not a curse, it's a fixture list, and it's the most quoted stat in this city.`,
    note: {
      body: `Three sides have won the league after losing both fixtures to the eventual champion, most recently in 2016 and 2021. The claim appears to count only the last ten seasons.`,
      sources: [
        { label: 'League archive, 1994–2025', url: 'https://www.legue.fr/archives' },
        { label: 'Fixture records, 2021', url: 'https://www.legue.fr/archives/2021' },
      ],
      helpfulCount: 1890,
    },
  }),
  P({
    key: 'sp-stadium-tram',
    handle: 'touchlineeconomist',
    age: 30,
    topics: ['sports', 'cities'],
    heat: 1.5,
    content: `the stadium holds 62,000. the tram holds 400. the club funded the stadium and the city funded the tram, and only one of them is on the poster.`,
    media: [
      bar({
        seed: 'stadium-tram',
        alt: 'Bar chart comparing stadium capacity of 62,000 with tram capacity of 400.',
        title: 'capacity',
        subtitle: 'one matchday',
        labels: ['stadium', 'tram'],
        values: [62000, 400],
        caption: 'the queue after the final whistle is 90 minutes.',
      }),
    ],
  }),
  P({
    key: 'sp-player-a-b',
    handle: 'pace_and_space',
    age: 240,
    topics: ['sports'],
    heat: 1.8,
    content: `player A: 24 points on 27 shots. player B: 17 points on 9 shots. the discourse has picked A, the coach has picked A, and the scoreboard has picked B for eleven straight games.`,
  }),
  P({
    key: 'sp-win-probability',
    handle: 'followon',
    age: 300,
    topics: ['sports'],
    heat: 1.2,
    content: `the win probability line is the whole match in one picture. 8% at tea, 34% after the drop, 71% after the review, 100% after the light.`,
    media: [
      line({
        seed: 'win-prob-day4',
        alt: 'Line chart of win probability across day four, rising from 8 percent at tea to 100 percent at stumps.',
        title: 'win probability, day 4',
        subtitle: 'ball by ball',
        labels: ['tea', 'over 61', 'drop', 'review', 'light'],
        values: [8, 11, 34, 71, 100],
        unit: '%',
        caption: 'the drop is the hinge.',
      }),
    ],
  }),
  P({
    key: 'sp-better-players',
    handle: 'lowblockpoet',
    age: 800,
    topics: ['sports'],
    heat: 1.1,
    content: `you don't beat it with better players. you beat it by making the first pass go backwards, which no winger wants to do and every manager says they want.`,
  }),
  P({
    key: 'sp-usage-tax',
    handle: 'pace_and_space',
    age: 1100,
    topics: ['sports'],
    heat: 1.35,
    content: `usage is a tax and somebody has to pay it. the guy paying it is the reason the other four look efficient, and he is the one the crowd boos.`,
    media: [
      line({
        seed: 'usage-tax',
        alt: 'Line chart of team efficiency falling as the highest-usage player share rises.',
        title: 'team efficiency vs usage share',
        subtitle: 'one season, 30 teams',
        labels: ['18%', '22%', '26%', '30%', '34%'],
        values: [58.1, 57.4, 56.2, 54.9, 53.1],
        unit: '%',
        caption: 'the slope is the argument.',
      }),
    ],
  }),
  P({
    key: 'sp-bus-lane',
    handle: 'touchlineeconomist',
    age: 1500,
    topics: ['sports', 'cities'],
    heat: 1.0,
    content: `the club spent 41 million on a striker and nothing on the road that gets 62,000 people to the stadium. the road is a bus lane with a plan from 2009 and a mayor who likes the plan.`,
  }),
  P({
    key: 'sp-schedule-mood',
    handle: 'followon',
    age: 2200,
    topics: ['sports'],
    heat: 1.6,
    resurfaced: true,
    content: `the schedule is a mood. five tests in six weeks and the fifth one is decided by who still has a knee.`,
  }),
  P({
    key: 'sp-defending-skill',
    handle: 'lowblockpoet',
    age: 2600,
    topics: ['sports'],
    heat: 0.9,
    content: `defending is a skill and it is the only skill nobody puts in a highlight package. that is why the good ones are described as "committed" instead of "good".`,
  }),
  P({
    key: 'sp-number-not-points',
    handle: 'pace_and_space',
    age: 3200,
    topics: ['sports'],
    heat: 1.1,
    content: `the number is not points. the number has never been points. points are what the number produces when the team around it is good, which is why the same player is "empty calories" on one team and "the engine" on another.`,
  }),

  // -------------------------------------------------------------- markets
  P({
    key: 'mk-implied-cuts',
    handle: 'basispoints',
    age: 14,
    topics: ['markets'],
    heat: 1.8,
    content: `the market priced three cuts in January, one in March, and zero in April. nothing changed except the market.`,
    media: [
      line({
        seed: 'implied-cuts',
        alt: 'Line chart of implied 2026 rate cuts falling from three to zero between January and April.',
        title: 'implied 2026 cuts',
        subtitle: 'overnight index swaps',
        labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May'],
        values: [3, 2.6, 1.1, 0, 0.2],
        caption: 'same data. different mood.',
      }),
    ],
  }),
  P({
    key: 'mk-never-priced',
    handle: 'basispoints',
    age: 90,
    topics: ['markets'],
    heat: 1.4,
    content: `the market has never priced this many cuts this early. that sentence has been published in four of the last six years, which is itself the more interesting statistic.`,
    note: {
      body: `It has. June 2019 and March 2020 both priced more cuts, further out on the curve, and the phrase appeared in commentary in both periods.`,
      sources: [
        { label: 'CME FedWatch archive', url: 'https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html' },
        { label: 'BIS Quarterly Review, 2024', url: 'https://www.bis.org/publ/qtrpdf/r_qt2403.htm' },
      ],
      helpfulCount: 1120,
    },
  }),
  P({
    key: 'mk-day-41',
    handle: 'drawdown_diary',
    age: 40,
    topics: ['markets'],
    heat: 1.3,
    content: `Day 41: added to a loser because the thesis was still true. the thesis is still true. the position is now 34% of the account, which is a number i wrote down as a rule and then read past.`,
  }),
  P({
    key: 'mk-risk-management',
    handle: 'drawdown_diary',
    age: 300,
    topics: ['markets'],
    heat: 1.1,
    content: `my risk management was also buy the dip.`,
  }),
  P({
    key: 'mk-03-percent',
    handle: 'illiquid_assets',
    age: 60,
    topics: ['markets'],
    heat: 1.2,
    content: `a 0.3% stake traded at a 12% discount and the fund marked the other 99.7% up by 4%. that is not a valuation, it is a rumour with a notary.`,
  }),
  P({
    key: 'mk-long-term',
    handle: 'linegoesup',
    age: 8,
    topics: ['markets', 'humor'],
    heat: 2.2,
    content: `sir, the chart is down 34% and the axis label says "long term". at some point long term is just a hostage situation with a nicer font.`,
    media: [
      line({
        seed: 'long-term',
        alt: 'Line chart of a portfolio falling 34 percent from its peak, with the axis labelled long term.',
        title: 'long term',
        subtitle: 'index, 2021 = 100',
        labels: ['2021', '2022', '2023', '2024', '2025', '2026'],
        values: [100, 88, 79, 84, 72, 66],
        caption: 'the font is a nice serif.',
      }),
    ],
  }),
  P({
    key: 'mk-hostage',
    handle: 'linegoesup',
    age: 200,
    topics: ['markets', 'humor'],
    heat: 1.7,
    content: `every earnings call now has a slide called "durable growth" and a chart that starts in 2023, which is when the growth started being durable.`,
  }),
  P({
    key: 'mk-12bp',
    handle: 'basispoints',
    age: 700,
    topics: ['markets'],
    heat: 1.0,
    content: `the data was revised by 0.1 and the curve moved 12bp. that is not a reaction to data, it is a reaction to positioning, and positioning is a nicer word for everyone being in the same trade.`,
  }),
  P({
    key: 'mk-marks-realized',
    handle: 'illiquid_assets',
    age: 900,
    topics: ['markets'],
    heat: 0.95,
    content: `marks versus realized, same vintage, 14 funds. the gap is the whole industry and it is not hidden, it is on page 118.`,
    media: [
      bar({
        seed: 'marks-realized',
        alt: 'Bar chart comparing reported marks with realized proceeds across fourteen funds.',
        title: 'mark minus realized',
        subtitle: 'same vintage, 14 funds',
        labels: ['A', 'B', 'C', 'D', 'E'],
        values: [0.41, 0.39, 0.35, 0.16, 0.16],
        unit: 'x',
        caption: 'fund C is the one everyone cites as the benchmark.',
      }),
    ],
  }),
  P({
    key: 'mk-day-96',
    handle: 'drawdown_diary',
    age: 1400,
    topics: ['markets'],
    heat: 1.0,
    content: `Day 96: closed the position at breakeven. the market then moved 40% in my direction. i am not going to talk about it and i am definitely not going to look at it.`,
  }),
  P({
    key: 'mk-three-cuts',
    handle: 'basispoints',
    age: 2200,
    topics: ['markets'],
    heat: 1.5,
    resurfaced: true,
    content: `three cuts priced, one delivered, zero apologies. the apology is the part that never gets priced.`,
    media: [
      line({
        seed: 'priced-vs-delivered',
        alt: 'Line chart comparing cuts priced at the start of the year with cuts actually delivered.',
        title: 'priced vs delivered',
        subtitle: 'cuts, start of the year',
        labels: ['Jan', 'Mar', 'May', 'Jul', 'Sep', 'Nov'],
        values: [3, 2.4, 2.1, 1.6, 1.1, 1],
        secondary: [0, 0, 0.25, 0.25, 1, 1],
        caption: 'priced at the start of the year. delivered: one.',
      }),
    ],
  }),
  P({
    key: 'mk-earnings-one-chart',
    handle: 'linegoesup',
    age: 2600,
    topics: ['markets'],
    heat: 1.2,
    content: `the entire earnings call in one chart, and the chart is a bar chart, and the bar is a buyback.`,
    media: [
      metric({
        seed: 'buyback-card',
        alt: 'Metric card showing a 4.2 billion dollar buyback against 1.1 billion in capital expenditure.',
        title: 'buyback 4.2B',
        subtitle: 'capex 1.1B',
        value: 4.2,
        unit: 'B',
        caption: 'durable growth.',
      }),
    ],
  }),
  P({
    key: 'mk-page-118',
    handle: 'illiquid_assets',
    age: 3000,
    topics: ['markets'],
    heat: 0.85,
    content: `page 118, footnote 14: the 2024 valuation is the 2021 valuation with a new date and a new comparable. the comparable is the 2021 valuation.`,
  }),
  // --------------------------------------------------------------- cities
  P({
    key: 'city-four-lanes',
    handle: 'curbcut',
    age: 20,
    topics: ['cities'],
    heat: 1.9,
    content: `this street had four lanes and nobody on it. now it has two lanes, eleven trees, and a man selling oranges at 7am. the traffic count is unchanged and we have data going back to 2014.`,
    media: [
      art({
        seed: 'carrer-2019',
        alt: 'Editorial illustration of a wide four-lane street with no pedestrians, seen from above.',
        title: 'Carrer de la Llum',
        subtitle: '2019',
        caption: 'four lanes. one car. two minutes of counting.',
        aspect: 1.0,
      }),
      art({
        seed: 'carrer-2025',
        alt: 'Editorial illustration of the same street with two lanes, eleven trees and a market stall.',
        title: 'Carrer de la Llum',
        subtitle: '2025',
        caption: 'same street, same count, different street.',
        aspect: 1.0,
      }),
    ],
  }),
  P({
    key: 'city-the-experiment',
    handle: 'curbcut',
    age: 140,
    topics: ['cities'],
    heat: 1.45,
    content: `seven years later the council still calls it "the experiment". if a thing works for seven years and you still call it an experiment, the experiment is you.`,
  }),
  P({
    key: 'city-map-interchange',
    handle: 'transitmapghost',
    age: 6,
    topics: ['cities', 'design'],
    heat: 1.2,
    content: `redrew the interchange with the platforms stacked instead of side by side. same tracks, same budget, 140 metres of walking removed.`,
    media: [
      art({
        seed: 'interchange-map',
        alt: 'Abstract transit diagram of two lines crossing with stacked platforms and six station dots.',
        title: 'one interchange',
        subtitle: 'before / after',
        caption: 'the river is the pale curve. it is not to scale.',
        aspect: 1.0,
      }),
    ],
  }),
  P({
    key: 'city-platform-doors',
    handle: 'transitmapghost',
    age: 400,
    topics: ['cities'],
    heat: 1.0,
    content: `the only metro in the world with platform screen doors on every line. this is the correct way to build a system and nobody wants to pay for it.`,
    note: {
      body: `At least nine systems have full platform screen door coverage, including Singapore, Seoul, Kuala Lumpur and Copenhagen.`,
      sources: [
        { label: 'UITP, platform screen doors', url: 'https://www.uitp.org/publications/' },
        { label: 'LTA system map', url: 'https://www.lta.gov.sg/content/ltagov/en/map.html' },
      ],
      helpfulCount: 764,
    },
  }),
  P({
    key: 'city-no-benches',
    handle: 'thirdplace_theory',
    age: 70,
    topics: ['cities'],
    heat: 1.3,
    content: `40 coffee shops and no benches. we built the thing people buy and skipped the thing people use, and now the square is a corridor with a queue in it.`,
  }),
  P({
    key: 'city-parking-retail',
    handle: 'curbcut',
    age: 500,
    topics: ['cities'],
    heat: 1.1,
    content: `removed 31 parking spaces, added 4 loading bays and 2 bike racks. retail revenue on the block, before and after. the loading bays are the ones that moved it.`,
    media: [
      bar({
        seed: 'parking-retail',
        alt: 'Bar chart of block retail revenue before and after removing 31 parking spaces.',
        title: 'block revenue',
        subtitle: 'index, 2018 = 100',
        labels: ['2018', '2019', '2021', '2023', '2025'],
        values: [100, 103, 96, 112, 121],
        caption: '2018 = 100. the dip is the roadworks.',
      }),
    ],
  }),
  P({
    key: 'city-river-11km',
    handle: 'transitmapghost',
    age: 800,
    topics: ['cities'],
    heat: 0.85,
    content: `the river is 11km of walking and 3 bridges. everyone draws it as a blue line and nobody draws the bridges.`,
  }),
  P({
    key: 'city-plaza-shade',
    handle: 'thirdplace_theory',
    age: 1100,
    topics: ['cities'],
    heat: 0.95,
    content: `we keep building the first thing. a plaza with no shade is a parking lot with better intentions.`,
  }),
  P({
    key: 'city-rumour-traffic',
    handle: 'curbcut',
    age: 1600,
    topics: ['cities'],
    heat: 1.6,
    content: `a street with four lanes and nobody on it is not a road, it is a rumour about traffic that got a budget.`,
  }),
  P({
    key: 'city-two-interchanges',
    handle: 'transitmapghost',
    age: 2200,
    topics: ['cities', 'design'],
    heat: 1.35,
    resurfaced: true,
    content: `two cities, same population, same number of lines. one draws the interchange as a single dot and it is a 400m walk. the other draws it as a shape and it is 40m. the map is the product.`,
    media: [
      art({
        seed: 'two-interchanges-dot',
        alt: 'Transit diagram with the interchange drawn as a single dot between two lines.',
        title: 'the dot',
        subtitle: '400m of walking',
        caption: 'one dot, four platforms, no shelter.',
        aspect: 1.0,
      }),
      art({
        seed: 'two-interchanges-shape',
        alt: 'Transit diagram with the interchange drawn as a connected shape between two lines.',
        title: 'the shape',
        subtitle: '40m of walking',
        caption: 'same tracks. the drawing is the design.',
        aspect: 1.0,
      }),
    ],
  }),
  P({
    key: 'city-cafe-vs-place',
    handle: 'thirdplace_theory',
    age: 2600,
    topics: ['cities'],
    heat: 0.75,
    content: `the difference between a café and a place is whether you can stay without buying something. that is the entire test and most cities fail it in the same way.`,
  }),
  P({
    key: 'city-traffic-study',
    handle: 'curbcut',
    age: 3200,
    topics: ['cities'],
    heat: 1.0,
    content: `the traffic study everyone cites is 34 pages, and page 12 says the model has no pedestrian term. i have been citing page 12 for a decade.`,
    link: {
      url: 'https://curbcut.es/notes/the-model-has-no-walking-term',
      host: 'curbcut.es',
      title: 'The model has no walking term',
      description: 'Thirty-four pages, one missing variable, and eleven years of policy built on it.',
      color: '#155E75',
    },
  }),

  // ---------------------------------------------------------------- humor
  P({
    key: 'hum-landlord-18',
    handle: 'dramatic_pause',
    age: 4,
    topics: ['humor'],
    heat: 2.45,
    content: `my landlord raised the rent 18% and called it "market alignment".

sir, the market is a concept. the ceiling is leaking.`,
  }),
  P({
    key: 'hum-settings-notifications',
    handle: 'settings_menu',
    age: 11,
    topics: ['humor'],
    heat: 2.0,
    content: `opened settings to turn off notifications about settings changes

it asked if i was sure`,
  }),
  P({
    key: 'hum-future-of-work',
    handle: 'corporate_stoic',
    age: 24,
    topics: ['humor'],
    heat: 2.3,
    content: `"we are redefining the future of work" → everyone comes in on tuesdays.`,
  }),
  P({
    key: 'hum-rto-30',
    handle: 'corporate_stoic',
    age: 90,
    topics: ['humor'],
    heat: 2.0,
    content: `"companies that return to office outperform by 30%" → a number with no source, said confidently, in a room with a projector.`,
    note: {
      body: `No peer-reviewed study supports a 30% figure. The most-cited preprint (2024) found a 2–4% effect on retention, not performance, and its authors describe the result as preliminary.`,
      sources: [
        { label: 'Working paper, 2024 (SSRN)', url: 'https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4594599' },
        { label: 'NBER working paper 32/2024', url: 'https://www.nber.org/papers' },
      ],
      helpfulCount: 5310,
    },
  }),
  P({
    key: 'hum-hotel-breakfast',
    handle: 'dramatic_pause',
    age: 200,
    topics: ['humor'],
    heat: 1.8,
    content: `the hotel breakfast has a sign that says "please do not take food out of the dining area".

the sign is next to the door. the door leads to a conference room called "innovation".`,
  }),
  P({
    key: 'hum-building-door',
    handle: 'settings_menu',
    age: 340,
    topics: ['humor'],
    heat: 1.4,
    content: `my building has a door that only opens from the inside

i live on the outside`,
  }),
  P({
    key: 'hum-magnesium',
    handle: 'dramatic_pause',
    age: 600,
    topics: ['humor'],
    heat: 1.5,
    content: `magnesium fixed my sleep. two weeks, no 3am, no notes.

i have recommended it to four people and not one of them asked what else changed in those two weeks.`,
    note: {
      body: `Trials in people without a deficiency show no consistent effect on sleep. A 2021 meta-analysis (n = 1,204) found a 3-minute difference in sleep onset versus placebo.`,
      sources: [
        { label: 'Sleep Medicine Reviews, 2021', url: 'https://doi.org/10.1016/j.smrv.2021.101438' },
        { label: 'NIH ODS, magnesium', url: 'https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/' },
      ],
      helpfulCount: 3080,
    },
  }),
  P({
    key: 'hum-circle-back',
    handle: 'corporate_stoic',
    age: 700,
    topics: ['humor'],
    heat: 1.6,
    content: `"let's circle back" → i will never speak to you again, politely, in a way that generates a calendar invite.`,
  }),
  P({
    key: 'hum-coffee-tip',
    handle: 'settings_menu',
    age: 1100,
    topics: ['humor'],
    heat: 1.2,
    content: `ordered a coffee. the machine asked for a tip

the machine is a machine`,
  }),
  P({
    key: 'hum-airline-bag',
    handle: 'dramatic_pause',
    age: 1500,
    topics: ['humor'],
    heat: 2.6,
    resurfaced: true,
    content: `the airline lost my bag and offered me 4,000 miles.

sir, i would like the bag.`,
  }),
  P({
    key: 'hum-unlimited-pto',
    handle: 'corporate_stoic',
    age: 2000,
    topics: ['humor'],
    heat: 1.9,
    content: `"unlimited PTO" → we will notice.`,
  }),
  P({
    key: 'hum-more-button',
    handle: 'settings_menu',
    age: 2400,
    topics: ['humor'],
    heat: 1.0,
    content: `found a button labeled "more"

more of what. pressed it. nothing happened. correct`,
  }),
  P({
    key: 'hum-more-with-less',
    handle: 'corporate_stoic',
    age: 3000,
    topics: ['humor'],
    heat: 1.45,
    content: `"we're doing more with less" → we're doing less with less and calling it focus.`,
  }),
  P({
    key: 'hum-org-chart-art',
    handle: 'settings_menu',
    age: 500,
    topics: ['humor', 'design'],
    heat: 1.05,
    content: `the new org chart

nobody reports to the people who do the work`,
    media: [
      art({
        seed: 'org-chart',
        alt: 'Editorial illustration of an org chart where every box connects upward and none connect to the work.',
        title: 'org chart, v4',
        subtitle: 'drawn by committee',
        caption: 'the dotted line is "dotted line".',
        aspect: 1.2,
      }),
    ],
  }),
];

interface ThreadDraft {
  key: string;
  handle: string;
  age: number;
  topics: string[];
  heat: number;
  parts: SeedThreadPart[];
}

function T(d: ThreadDraft): SeedThread {
  return {
    key: d.key,
    handle: d.handle,
    ageMinutes: d.age,
    topics: d.topics,
    parts: d.parts,
    engagement: engagementFor(d.key, d.handle, d.age, d.heat, d.topics[0]),
  };
}

export const SEED_THREADS: SeedThread[] = [
  T({
    key: 'th-eval-costume',
    handle: 'draselmour',
    age: 210,
    topics: ['ai'],
    heat: 2.2,
    parts: [
      {
        content: `a benchmark is a claim about the world wearing the costume of a number. we ran the same model, same prompts, same week, six times. [1/4]`,
      },
      {
        content: `71.4, 71.4, 69.8, 71.4, 68.2, 71.4. the spread inside one model is 3.2 points. the published gap between the two models everyone is arguing about is 1.1. [2/4]`,
        media: [
          line({
            seed: 'six-runs-spread',
            alt: 'Line chart of six runs of the same model, ranging 68.2 to 71.4 percent.',
            title: 'one model, six runs',
            subtitle: 'same suite, temperature 0',
            labels: ['1', '2', '3', '4', '5', '6'],
            values: [71.4, 71.4, 69.8, 71.4, 68.2, 71.4],
            unit: '%',
            caption: 'the band is 3.2 points wide.',
          }),
        ],
      },
      {
        content: `the suite cannot see it because 1,200 items are decided by 40. one bad sampling pass on those 40 moves the headline number, and nobody audits the 40. [3/4]`,
        media: [
          bar({
            seed: 'item-deciles',
            alt: 'Bar chart showing score contribution concentrated in the first decile of eval items.',
            title: 'which items decide the score',
            subtitle: 'share of total, by decile',
            labels: ['1', '2', '3', '4', '5', '6'],
            values: [41, 18, 12, 9, 7, 5],
            unit: '%',
            caption: 'decile 1 is 40 items.',
          }),
        ],
      },
      {
        content: `the boring fix is a held-out set drawn from after the cutoff, sampled from what you actually ship. one afternoon. it embarrasses everyone in the room. that is the whole reason nobody does it.`,
      },
    ],
  }),
  T({
    key: 'th-alert-fired',
    handle: 'bigredbutton',
    age: 380,
    topics: ['engineering'],
    heat: 1.85,
    parts: [
      {
        content: `the alert fired correctly. nobody was awake. 03:14, p99 latency 40ms over budget for 11 minutes, and the page went to a phone face down on a nightstand in Glasgow. [1/4]`,
      },
      {
        content: `the alert was right. the threshold was right. the runbook was right. the on-call rotation had one name on it because "the system is stable". [2/4]`,
      },
      {
        content: `the human single point of failure is not the person. it is the assumption that one person is a system. [3/4]`,
      },
      {
        content: `we changed one thing: every page now goes to two phones, one of them in a timezone that is awake. it costs nothing. it took nine months to get approved.`,
      },
    ],
  }),
  T({
    key: 'th-settings-graveyard',
    handle: 'gridcrimes',
    age: 640,
    topics: ['design'],
    heat: 1.85,
    parts: [
      {
        content: `your settings page is a graveyard of decisions. 47 toggles. i tested every one on a real account, one at a time, over two afternoons. [1/4]`,
      },
      {
        content: `3 changed something a user would notice. 9 changed something only the team would notice. 19 did nothing at all. 16 were duplicates with different names. [2/4]`,
        media: [
          metric({
            seed: 'toggles-tested',
            alt: 'Metric card showing 47 toggles tested and 3 that matter.',
            title: '47 tested',
            subtitle: '3 matter',
            value: 47,
            unit: '',
            caption: '19 do nothing. 16 are duplicates.',
          }),
        ],
      },
      {
        content: `the deletion method: turn each one off, use the product for a day, see if anyone emails. the email you get is the feature. everything else is a preference. [3/4]`,
      },
      {
        content: `you will get exactly one angry email and it will be from the person who asked for the toggle. reply with the diff. they will say "fair".`,
      },
    ],
  }),
  T({
    key: 'th-41k-mrr',
    handle: 'warmintro',
    age: 1500,
    topics: ['startups'],
    heat: 1.4,
    parts: [
      {
        content: `41k MRR, 3 people, and i still do the support tickets. here is the part that does not go in the deck. [1/4]`,
      },
      {
        content: `it took 26 months to get from 8.2k to 41k. two of those months went backwards. i paid myself nothing for 14 of them and my co-founder paid herself less. [2/4]`,
      },
      {
        content: `the thing i would cut: the second product. four customers, 40% of my week, and i keep it because cutting it feels like admitting the first four months were wrong. [3/4]`,
      },
      {
        content: `the thing i would never cut: the 20-minute onboarding call. it is the only place i hear the words customers use instead of the words we use.`,
      },
    ],
  }),
  T({
    key: 'th-ash-layer',
    handle: 'deepfieldnotes',
    age: 2200,
    topics: ['science'],
    heat: 1.35,
    parts: [
      {
        content: `there is a layer of ash under a lake in Sumatra, 4cm thick, 74,000 years old. it is also in India. it is also in Malawi. [1/4]`,
      },
      {
        content: `we found it by accident. the core was drilled for monsoon reconstruction and the ash was in the way, which is the most common way anything gets dated. [2/4]`,
      },
      {
        content: `the same ash on three continents means one eruption put material across half the planet. the volume estimate is 2,800 cubic kilometres, and it has grown every year since 2019. [3/4]`,
        media: [
          art({
            seed: 'tephra-map',
            alt: 'Editorial illustration of an ash plume spreading west from Sumatra across the Indian Ocean.',
            title: 'one eruption',
            subtitle: '74 ka, three continents',
            caption: 'the plume is a reconstruction. the ash is not.',
            aspect: 1.4,
          }),
        ],
      },
      {
        content: `what it dates: the eruption, and everything above and below it in three separate archives. one eruption, three continents, one calendar.`,
      },
    ],
  }),
  T({
    key: 'th-third-act',
    handle: 'thirdactproblem',
    age: 900,
    topics: ['culture'],
    heat: 1.5,
    parts: [
      {
        content: `the third act fails because the first two were about a person and the third is about an idea. [1/4]`,
      },
      {
        content: `two films that survive it: Aftersun, where the third act is a person remembering, and Parasite, where the third act is a staircase. neither one stops being about someone. [2/4]`,
      },
      {
        content: `one that does not: any film where the villain becomes a metaphor in the last twenty minutes. the metaphor has no legs, so the film carries it, and the film is tired. [3/4]`,
      },
      {
        content: `studios keep doing it because an idea is cheaper to market than a person. a person can be wrong. a person can be disliked. an idea just needs a poster.`,
      },
    ],
  }),
  T({
    key: 'th-low-block-queue',
    handle: 'lowblockpoet',
    age: 300,
    topics: ['sports'],
    heat: 1.75,
    parts: [
      {
        content: `the low block is not defensive. it is a queue. [1/4]`,
      },
      {
        content: `the trap is in the first twenty minutes, when the opponent still believes the space behind the midfield is available. it is available. that is the point. [2/4]`,
      },
      {
        content: `the actual counter is not a better striker. it is a midfielder willing to receive with his back to goal and pass backwards twice, which is the least marketable skill in football. [3/4]`,
      },
      {
        content: `which is why the teams that beat it look boring and the teams that lose to it look exciting. the highlight package has never once contained the answer.`,
      },
    ],
  }),
  T({
    key: 'th-rumour-notary',
    handle: 'illiquid_assets',
    age: 1300,
    topics: ['markets'],
    heat: 1.25,
    parts: [
      {
        content: `a rumour with a notary. a 0.3% stake traded at a 12% discount and the fund marked the other 99.7% up by 4%. [1/4]`,
      },
      {
        content: `the mark propagates because the next fund uses the last trade as the comparable, and the trade after that uses the new mark. nobody in the chain has to be dishonest. [2/4]`,
      },
      {
        content: `who it hurts: the pension that buys at the mark, and the LP who cannot redeem at it. one of them has a lawyer. [3/4]`,
      },
      {
        content: `what disclosure would fix: the trade size, the discount, and the date. three numbers. that is the entire ask and it has been the entire ask since 2009.`,
      },
    ],
  }),
  T({
    key: 'th-four-lanes',
    handle: 'curbcut',
    age: 1700,
    topics: ['cities'],
    heat: 1.5,
    parts: [
      {
        content: `four lanes, nobody on it. [1/4]`,
      },
      {
        content: `we removed two lanes in 2019, added eleven trees and a loading bay. the 2024 traffic count is within 2% of 2014. i have the counts, the council has the counts. [2/4]`,
      },
      {
        content: `the politics: it is still called "the experiment" by the council that approved it, seven years later, in the same sentence as "if it works". [3/4]`,
      },
      {
        content: `if a thing works for seven years and you still call it an experiment, the experiment is you.`,
      },
    ],
  }),
  T({
    key: 'th-all-hands-guide',
    handle: 'corporate_stoic',
    age: 700,
    topics: ['humor'],
    heat: 1.9,
    parts: [
      {
        content: `a translation guide for your company's all-hands. [1/4]`,
      },
      {
        content: `"we're being intentional about headcount" → there is a list. [2/4]`,
      },
      {
        content: `"we're investing in our people" → there is a training module. it is 40 minutes. it is about phishing. [3/4]`,
      },
      {
        content: `"thank you for your patience" → thank you for your compliance. the one sincere sentence is usually the last one and it is usually three words.`,
      },
    ],
  }),
];

interface PollDraft {
  key: string;
  handle: string;
  age: number;
  topics: string[];
  heat: number;
  content: string;
  options: { label: string; votes: number }[];
  endsIn: number;
}

function poll(d: PollDraft): SeedPoll {
  return {
    key: d.key,
    handle: d.handle,
    content: d.content,
    ageMinutes: d.age,
    topics: d.topics,
    options: d.options,
    endsInMinutes: d.endsIn,
    engagement: engagementFor(d.key, d.handle, d.age, d.heat, d.topics[0]),
  };
}

export const SEED_POLLS: SeedPoll[] = [
  poll({
    key: 'poll-tap-target',
    handle: 'gridcrimes',
    age: 120,
    topics: ['design'],
    heat: 1.6,
    content: `which tap target do you actually ship?`,
    options: [
      { label: '44px', votes: 2650 },
      { label: '48px', votes: 3120 },
      { label: '40px and we know', votes: 1490 },
      { label: "no idea, it's in the component", votes: 1152 },
    ],
    endsIn: 45,
  }),
  poll({
    key: 'poll-how-many-tabs',
    handle: 'settings_menu',
    age: 900,
    topics: ['humor'],
    heat: 1.7,
    content: `how many tabs`,
    options: [
      { label: '1-10 (liar)', votes: 2180 },
      { label: '11-30 (normal)', votes: 6540 },
      { label: '31-80 (fine)', votes: 7310 },
      { label: 'i have a system and the system is fear', votes: 5850 },
    ],
    endsIn: 78,
  }),
  poll({
    key: 'poll-slow-query',
    handle: 'slowquery',
    age: 520,
    topics: ['engineering'],
    heat: 1.3,
    content: `your slowest query is slow because`,
    options: [
      { label: 'missing index', votes: 2410 },
      { label: 'wrong index', votes: 1180 },
      { label: 'eleven indexes', votes: 1620 },
      { label: "it's not the query, it's the ORM", votes: 1694 },
    ],
    endsIn: 115,
  }),
  poll({
    key: 'poll-trust-less',
    handle: 'draselmour',
    age: 380,
    topics: ['ai'],
    heat: 1.5,
    content: `which do you trust less`,
    options: [
      { label: 'a benchmark', votes: 2140 },
      { label: 'a demo', votes: 3410 },
      { label: 'an eval suite we wrote ourselves', votes: 2890 },
      { label: 'a founder saying "it just works"', votes: 2800 },
    ],
    endsIn: 220,
  }),
  poll({
    key: 'poll-what-killed-it',
    handle: 'dilutive',
    age: 1900,
    topics: ['startups'],
    heat: 1.2,
    content: `what actually killed your last company`,
    options: [
      { label: 'we ran out of money', votes: 2010 },
      { label: 'we ran out of conviction', votes: 980 },
      { label: 'we built the wrong thing well', votes: 1440 },
      { label: 'co-founder thing, not discussing it', votes: 688 },
    ],
    endsIn: -90,
  }),
  poll({
    key: 'poll-one-mission',
    handle: 'perijove',
    age: 700,
    topics: ['science'],
    heat: 1.4,
    content: `one mission gets funded. pick.`,
    options: [
      { label: 'Europa lander', votes: 2810 },
      { label: 'Mars sample return', votes: 3120 },
      { label: 'a 30m telescope', votes: 1840 },
      { label: 'none, fund 400 small ones', votes: 2006 },
    ],
    endsIn: 340,
  }),
  poll({
    key: 'poll-third-act-fails',
    handle: 'thirdactproblem',
    age: 1100,
    topics: ['culture'],
    heat: 1.3,
    content: `the third act fails because`,
    options: [
      { label: "it's about an idea", votes: 1120 },
      { label: 'the studio recut it', votes: 940 },
      { label: 'there was never a third act', votes: 1380 },
      { label: "it's a 2h20 film that should be 1h50", votes: 1062 },
    ],
    endsIn: 500,
  }),
  poll({
    key: 'poll-low-block',
    handle: 'lowblockpoet',
    age: 240,
    topics: ['sports'],
    heat: 1.8,
    content: `the low block is`,
    options: [
      { label: 'cowardice', votes: 1840 },
      { label: 'art', votes: 2410 },
      { label: 'both, obviously', votes: 5120 },
      { label: 'a wage bill problem disguised as tactics', votes: 3720 },
    ],
    endsIn: 620,
  }),
  poll({
    key: 'poll-real-number',
    handle: 'basispoints',
    age: 1500,
    topics: ['markets'],
    heat: 1.1,
    content: `the real number is`,
    options: [
      { label: 'the one in the deck', votes: 730 },
      { label: 'the one in the footnote', votes: 3120 },
      { label: 'the one nobody asked about', votes: 1840 },
      { label: 'there is no number, there is a mood', votes: 1641 },
    ],
    endsIn: 760,
  }),
  poll({
    key: 'poll-parking-tree',
    handle: 'curbcut',
    age: 2600,
    topics: ['cities'],
    heat: 1.4,
    content: `would you trade your parking spot for a tree`,
    options: [
      { label: 'yes, immediately', votes: 7120 },
      { label: 'yes, but not mine', votes: 3410 },
      { label: 'no, and I do not own a car', votes: 1240 },
      { label: 'I own a car and I would still say yes', votes: 3434 },
    ],
    endsIn: 180,
  }),
  poll({
    key: 'poll-like-a-family',
    handle: 'corporate_stoic',
    age: 300,
    topics: ['humor'],
    heat: 2.0,
    content: `"we're like a family here" means`,
    options: [
      { label: 'we have no process', votes: 4120 },
      { label: 'we will ask about your weekend', votes: 3210 },
      { label: "the founder's mother does the books", votes: 2840 },
      { label: 'you will be laid off by a person who cries', votes: 8492 },
    ],
    endsIn: 960,
  }),
  poll({
    key: 'poll-overrated-word',
    handle: 'tasteandtype',
    age: 800,
    topics: ['design', 'startups'],
    heat: 1.2,
    content: `the most overrated word in product`,
    options: [
      { label: 'delightful', votes: 3120 },
      { label: 'intuitive', votes: 2410 },
      { label: 'seamless', votes: 2890 },
      { label: 'AI-powered', votes: 2021 },
    ],
    endsIn: 1100,
  }),
];

interface QuoteDraft {
  key: string;
  handle: string;
  age: number;
  topics: string[];
  heat: number;
  quoteKey: string;
  content: string;
}

function Q(d: QuoteDraft): SeedQuote {
  return {
    key: d.key,
    handle: d.handle,
    quoteKey: d.quoteKey,
    content: d.content,
    ageMinutes: d.age,
    topics: d.topics,
    engagement: engagementFor(d.key, d.handle, d.age, d.heat, d.topics[0]),
  };
}

export const SEED_QUOTES: SeedQuote[] = [
  Q({
    key: 'q-six-versions',
    handle: 'grainofsalts',
    age: 180,
    topics: ['ai'],
    heat: 1.5,
    quoteKey: 'ai-six-versions',
    content: `the "same suite, same week" part is doing all the work here and it is in the second clause. move it to the first line and the post doubles.`,
  }),
  Q({
    key: 'q-implied-cuts',
    handle: 'linegoesup',
    age: 9,
    topics: ['markets', 'humor'],
    heat: 1.6,
    quoteKey: 'mk-implied-cuts',
    content: `three cuts in January, zero in April, identical data. the most expensive mood ring ever built.`,
  }),
  Q({
    key: 'q-usage-tax',
    handle: 'pace_and_space',
    age: 700,
    topics: ['sports'],
    heat: 1.4,
    quoteKey: 'sp-usage-tax',
    content: `applying this to basketball and the help defender is the tax collector. i am going to be insufferable about it all week.`,
  }),
  Q({
    key: 'q-47-toggles',
    handle: 'settings_menu',
    age: 10,
    topics: ['humor', 'design'],
    heat: 1.5,
    quoteKey: 'design-47-toggles',
    content: `47 toggles. one of them is "reduce motion"

it does not reduce motion`,
  }),
  Q({
    key: 'q-landlord',
    handle: 'thirdactproblem',
    age: 2,
    topics: ['culture', 'humor'],
    heat: 1.3,
    quoteKey: 'hum-landlord-18',
    content: `this is a three-act structure and the ceiling is the inciting incident.`,
  }),
  Q({
    key: 'q-40px',
    handle: 'opticallycorrect',
    age: 95,
    topics: ['design'],
    heat: 1.2,
    quoteKey: 'poll-tap-target',
    content: `the 40px option is winning and every single reply is a person lying about their component library.`,
  }),
  Q({
    key: 'q-grew-400',
    handle: 'dilutive',
    age: 500,
    topics: ['startups'],
    heat: 1.25,
    quoteKey: 'su-grew-400',
    content: `the honest answer is the zero-salary line is the most impressive number in this thread and the one nobody will quote.`,
  }),
  Q({
    key: 'q-ash-band',
    handle: 'perijove',
    age: 20,
    topics: ['science'],
    heat: 1.1,
    quoteKey: 'sci-ash-band',
    content: `one eruption, three continents, four centimetres. this is the good stuff and it fits in a lunchbox.`,
  }),
  Q({
    key: 'q-wrong-apostrophe',
    handle: 'museumfatigue',
    age: 120,
    topics: ['culture', 'design'],
    heat: 1.0,
    quoteKey: 'design-prime-apostrophe',
    content: `the wrong apostrophe is the only part of the museum the visitors photograph.`,
  }),
  Q({
    key: 'q-team-of-three',
    handle: 'corporate_stoic',
    age: 15,
    topics: ['humor', 'startups'],
    heat: 1.2,
    quoteKey: 'su-support-tickets',
    content: `"a team of three" is the only honest use of the word team on this entire website.`,
  }),
  Q({
    key: 'q-eleven-trees',
    handle: 'transitmapghost',
    age: 12,
    topics: ['cities'],
    heat: 1.1,
    quoteKey: 'city-four-lanes',
    content: `the eleven trees are the interchange.`,
  }),
  Q({
    key: 'q-usage-commentary',
    handle: 'followon',
    age: 8,
    topics: ['sports'],
    heat: 1.0,
    quoteKey: 'mk-implied-cuts',
    content: `"the market priced three cuts" is going straight into the test match commentary and nobody can stop me.`,
  }),
  Q({
    key: 'q-dub-cover',
    handle: 'b_side_archivist',
    age: 60,
    topics: ['culture'],
    heat: 0.95,
    quoteKey: 'cult-subtitle-compare',
    content: `the dub is a cover version and every cover version is a criticism.`,
  }),
  Q({
    key: 'q-in-this-chart',
    handle: 'drawdown_diary',
    age: 4,
    topics: ['markets', 'humor'],
    heat: 1.3,
    quoteKey: 'mk-long-term',
    content: `sir, i am in this chart and i would like to be removed from this chart.`,
  }),
  Q({
    key: 'q-invoice-is-eval',
    handle: 'draselmour',
    age: 40,
    topics: ['ai'],
    heat: 1.35,
    quoteKey: 'ai-flight-demo',
    content: `the invoice is the eval. it is the only eval nobody argues with.`,
  }),
  Q({
    key: 'q-alert-phone',
    handle: 'nullcheck',
    age: 100,
    topics: ['engineering'],
    heat: 1.1,
    quoteKey: 'eng-alert-path',
    content: `the router is the only box in this diagram that has ever been tested, and it is the one that fails silently.`,
  }),
];

interface ReplyDraft {
  key: string;
  handle: string;
  toKey: string;
  content: string;
  age: number;
  topics?: string[];
}

function R(d: ReplyDraft): SeedReply {
  return {
    key: d.key,
    handle: d.handle,
    toKey: d.toKey,
    content: d.content,
    ageMinutes: d.age,
    topics: d.topics ?? [],
    engagement: replyEngagement(d.key, d.handle, d.age),
  };
}

export const SEED_REPLIES: SeedReply[] = [
  // ai
  R({
    key: 'r-eval-temp',
    handle: 'tokenvandal',
    toKey: 'ai-eval-config-slide',
    age: 22,
    content: `temperature is the first thing i ask for and the first thing nobody sends.`,
  }),
  R({
    key: 'r-six-errorbars',
    handle: 'grainofsalts',
    toKey: 'ai-six-versions',
    age: 240,
    content: `the error bars being the product is the whole argument and it is in the second sentence. i would have led with the 3.2.`,
  }),
  R({
    key: 'r-six-author',
    handle: 'draselmour',
    toKey: 'ai-six-versions',
    age: 180,
    content: `i led with it last year and nobody quoted it. the number goes first when it is smaller than the model gap.`,
  }),
  R({
    key: 'r-six-40items',
    handle: 'quietcompute',
    toKey: 'ai-six-versions',
    age: 150,
    content: `and the 3.2 is on a suite where 40 items decide the score. the real spread is worse.`,
  }),
  R({
    key: 'r-kv-comment',
    handle: 'draselmour',
    toKey: 'ai-kv-cache-code',
    age: 70,
    content: `"ask me why" is doing more work than the nine lines.`,
  }),
  R({
    key: 'r-kv-resize',
    handle: 'nullcheck',
    toKey: 'ai-kv-cache-code',
    age: 40,
    content: `does the quantized cache survive a resize? we lost 3% accuracy and a week to that.`,
  }),
  R({
    key: 'r-kv-resize-author',
    handle: 'tokenvandal',
    toKey: 'ai-kv-cache-code',
    age: 25,
    content: `it does now. it did not on tuesday.`,
  }),
  R({
    key: 'r-serving-retry',
    handle: 'slowquery',
    toKey: 'ai-serving-costs',
    age: 600,
    content: `stack C's number includes the retry budget, which is the honest way to measure and nobody does it.`,
  }),
  R({
    key: 'r-agent-invite',
    handle: 'perijove',
    toKey: 'ai-agent-while-loop',
    age: 30,
    content: `the calendar invite is always the demo because it is the only action that fails safely.`,
  }),
  R({
    key: 'r-agent-intern',
    handle: 'corporate_stoic',
    toKey: 'ai-agent-while-loop',
    age: 20,
    content: `"agent" is the word we used to call an intern with a credit card. i have the deck.`,
  }),
  R({
    key: 'r-flow-owner',
    handle: 'tokenvandal',
    toKey: 'ai-quietcompute-flow',
    age: 300,
    content: `box two has no owner because it is nobody's launch. it is everybody's pager.`,
  }),
  R({
    key: 'r-flow-author',
    handle: 'quietcompute',
    toKey: 'ai-quietcompute-flow',
    age: 200,
    content: `it is 61% of wall time and the org chart files it under platform.`,
  }),
  R({
    key: 'r-three-wall',
    handle: 'draselmour',
    toKey: 'ai-three-documents',
    age: 950,
    content: `the photograph of a wall is doing a lot of work here and it is earning it.`,
  }),
  R({
    key: 'r-three-realname',
    handle: 'quietcompute',
    toKey: 'ai-three-documents',
    age: 1000,
    content: `in fairness one of the three usually has a real name on it. it is just never the one anyone reads.`,
  }),
  R({
    key: 'r-three-repo',
    handle: 'tokenvandal',
    toKey: 'ai-three-documents',
    age: 900,
    content: `we have all three. they are in the same repo. they disagree.`,
  }),
  R({
    key: 'r-three-author',
    handle: 'grainofsalts',
    toKey: 'ai-three-documents',
    age: 860,
    content: `that is the most honest version of this i have seen and i am not certain it is a compliment.`,
  }),
  R({
    key: 'r-boring-march',
    handle: 'quietcompute',
    toKey: 'ai-boring-fix',
    age: 1800,
    content: `we did this in march. the model lost six points and we shipped it anyway. best quarter we have had.`,
  }),
  R({
    key: 'r-flight-14x',
    handle: 'draselmour',
    toKey: 'ai-flight-demo',
    age: 40,
    content: `fourteen bookings is a 14x recall on the only metric that costs money.`,
  }),

  // engineering
  R({
    key: 'r-idem-confession',
    handle: 'slowquery',
    toKey: 'eng-idempotency',
    age: 14,
    content: `Date.now() as an idempotency key is a confession.`,
  }),
  R({
    key: 'r-idem-uuid',
    handle: 'tokenvandal',
    toKey: 'eng-idempotency',
    age: 12,
    content: `we tried a uuid derived from the request body. it broke on retries with mutated bodies. there is no winning.`,
  }),
  R({
    key: 'r-dave-everyone',
    handle: 'bigredbutton',
    toKey: 'eng-ask-dave',
    age: 50,
    content: `Dave is load-bearing. i have a Dave. everyone has a Dave.`,
  }),
  R({
    key: 'r-dave-docs',
    handle: 'draselmour',
    toKey: 'eng-ask-dave',
    age: 44,
    content: `the comment is the only documentation that has ever been read by the person who needed it.`,
  }),
  R({
    key: 'r-index-nine',
    handle: 'nullcheck',
    toKey: 'eng-index-tax',
    age: 180,
    content: `index nine is always "we added it for the dashboard".`,
  }),
  R({
    key: 'r-index-nine-author',
    handle: 'slowquery',
    toKey: 'eng-index-tax',
    age: 150,
    content: `index nine was added for a dashboard that was decommissioned in 2023.`,
  }),
  R({
    key: 'r-index-write',
    handle: 'quietcompute',
    toKey: 'eng-index-tax',
    age: 200,
    content: `the write path is where an index goes to become someone else's problem.`,
  }),
  R({
    key: 'r-alert-four-hops',
    handle: 'nullcheck',
    toKey: 'eng-alert-path',
    age: 120,
    content: `four hops and the fourth one is the only one that can act. this diagram is a postmortem.`,
  }),
  R({
    key: 'r-alert-queue',
    handle: 'slowquery',
    toKey: 'eng-alert-path',
    age: 100,
    content: `every alert diagram has a person at the end and a queue in the middle and nobody draws the queue.`,
  }),
  R({
    key: 'r-blob-2mb',
    handle: 'bigredbutton',
    toKey: 'eng-select-star-blob',
    age: 300,
    content: `the blob is 2MB and the query is 40 bytes. i have written this exactly once and i still think about it.`,
  }),
  R({
    key: 'r-p50-board',
    handle: 'nullcheck',
    toKey: 'eng-p50-lie',
    age: 150,
    content: `p50 is what you show the board. p99 is what you are.`,
  }),
  R({
    key: 'r-p50-buckets',
    handle: 'tokenvandal',
    toKey: 'eng-p50-lie',
    age: 120,
    content: `the three-bucket histogram is a decision someone made in 2019 and nobody has reopened.`,
  }),
  R({
    key: 'r-quiet-weekends',
    handle: 'bigredbutton',
    toKey: 'eng-its-quiet',
    age: 1500,
    content: `"it's quiet" has killed more weekends than any incident.`,
  }),
  R({
    key: 'r-quiet-market',
    handle: 'drawdown_diary',
    toKey: 'eng-its-quiet',
    age: 1300,
    content: `same energy as "the market looks fine".`,
  }),
  R({
    key: 'r-retry-optimism',
    handle: 'nullcheck',
    toKey: 'eng-retry-wrapper',
    age: 1000,
    content: `four layers of optimism deep is the best description of our stack i have read.`,
  }),
  R({
    key: 'r-plan-polite',
    handle: 'slowquery',
    toKey: 'eng-seq-scan',
    age: 600,
    content: `the temp b-tree is the planner being polite. the planner is never polite.`,
  }),
  R({
    key: 'r-index-disk',
    handle: 'slowquery',
    toKey: 'eng-index-you-didnt-need',
    age: 2200,
    content: `and the disk fills at 3am on a sunday, which is the only time the disk fills.`,
  }),
  R({
    key: 'r-index-possession',
    handle: 'pace_and_space',
    toKey: 'eng-index-you-didnt-need',
    age: 2000,
    content: `same in basketball. the stat you did not need is a tax on every possession.`,
  }),
  R({
    key: 'r-vacuum-review',
    handle: 'nullcheck',
    toKey: 'eng-what-actually-happens',
    age: 700,
    content: `the vacuum line is the one that never makes it into the review.`,
  }),

  // design
  R({
    key: 'r-es-crime',
    handle: 'gridcrimes',
    toKey: 'design-three-es',
    age: 30,
    content: `40,000 boxes is the part that makes it a crime instead of a nitpick.`,
  }),
  R({
    key: 'r-es-photograph',
    handle: 'museumfatigue',
    toKey: 'design-three-es',
    age: 26,
    content: `the wrong "e" is the only part of the box anyone will photograph, which is your curse and their loss.`,
  }),
  R({
    key: 'r-es-weight',
    handle: 'motionperson',
    toKey: 'design-three-es',
    age: 20,
    content: `the third one is a different weight and it is the one on the shelf.`,
  }),
  R({
    key: 'r-apostrophe-cms',
    handle: 'gridcrimes',
    toKey: 'design-prime-apostrophe',
    age: 130,
    content: `the CMS escaping it is the real villain and nobody wants to say it out loud.`,
  }),
  R({
    key: 'r-onboarding-size',
    handle: 'tasteandtype',
    toKey: 'design-onboarding-11',
    age: 40,
    content: `the second company size field is the tell. someone copied a form and never deleted a row.`,
  }),
  R({
    key: 'r-onboarding-survey',
    handle: 'gridcrimes',
    toKey: 'design-onboarding-11',
    age: 30,
    content: `11 steps is not onboarding, it is a survey with a login.`,
  }),
  R({
    key: 'r-onboarding-cut',
    handle: 'warmintro',
    toKey: 'design-onboarding-11',
    age: 20,
    content: `we had nine. cut to three and activation went up 22%. the six we cut were all "nice to know".`,
  }),
  R({
    key: 'r-deletion-mind',
    handle: 'opticallycorrect',
    toKey: 'design-deletion-essay',
    age: 400,
    content: `the deletion exercise is the only review that has ever changed my mind about a feature.`,
  }),
  R({
    key: 'r-box-compliment',
    handle: 'museumfatigue',
    toKey: 'design-shipping-box-spur',
    age: 1800,
    content: `you are the only person who has ever looked at that box and i mean that as a compliment.`,
  }),
  R({
    key: 'r-checkout-label',
    handle: 'tasteandtype',
    toKey: 'design-checkout-compare',
    age: 1200,
    content: `the button label is the whole diff. "continue" is a question and "pay" is a promise.`,
  }),
  R({
    key: 'r-motion-fourth',
    handle: 'motionperson',
    toKey: 'design-motion-code',
    age: 260,
    content: `the fourth number is the one the design system review never asks about.`,
  }),

  // startups
  R({
    key: 'r-support-comma',
    handle: 'dilutive',
    toKey: 'su-support-tickets',
    age: 18,
    content: `"the error means the customer typed a comma" is the most founder sentence i have read this month.`,
  }),
  R({
    key: 'r-support-research',
    handle: 'tasteandtype',
    toKey: 'su-support-tickets',
    age: 12,
    content: `the support ticket is the only user research that arrives without a moderator.`,
  }),
  R({
    key: 'r-400-prepay',
    handle: 'ramen_profitable',
    toKey: 'su-grew-400',
    age: 500,
    content: `the annual prepay is the honest part. it is also the part the chart hides.`,
  }),
  R({
    key: 'r-400-5x',
    handle: 'corporate_stoic',
    toKey: 'su-grew-400',
    age: 400,
    content: `"400% growth" and "5x" are the same number and only one fits on a slide.`,
  }),
  R({
    key: 'r-round-partnership',
    handle: 'warmintro',
    toKey: 'su-round-is-slow',
    age: 25,
    content: `the partnership is the risk. i have been the partnership. i am sorry.`,
  }),
  R({
    key: 'r-round-pilot',
    handle: 'ramen_profitable',
    toKey: 'su-round-is-slow',
    age: 20,
    content: `the honest answer is usually "your best customer is a pilot".`,
  }),
  R({
    key: 'r-whynow-right',
    handle: 'warmintro',
    toKey: 'su-why-now-slide',
    age: 400,
    content: `ours said "because the incumbent raised prices". we were right and it still took nine months.`,
  }),
  R({
    key: 'r-cat-load',
    handle: 'ramen_profitable',
    toKey: 'su-metric-card',
    age: 260,
    content: `the cat is load bearing`,
  }),
  R({
    key: 'r-team-word',
    handle: 'warmintro',
    toKey: 'su-the-team',
    age: 700,
    content: `"the team" is the customer's word for you and the two other people who answer email.`,
  }),
  R({
    key: 'r-sentence-test',
    handle: 'dilutive',
    toKey: 'su-what-to-add',
    age: 100,
    content: `i have read 400 decks. the ones that fail the sentence test fail the round.`,
  }),
  R({
    key: 'r-price-fear',
    handle: 'warmintro',
    toKey: 'su-price-increase',
    age: 2000,
    content: `the four months of fear is the actual cost and nobody puts it in the pricing post.`,
  }),
  R({
    key: 'r-price-churn',
    handle: 'dilutive',
    toKey: 'su-price-increase',
    age: 1800,
    content: `3% churn on a 30% increase is the best trade in software and founders still will not do it.`,
  }),
  R({
    key: 'r-changelog-product',
    handle: 'ramen_profitable',
    toKey: 'su-changelog-ratio',
    age: 900,
    content: `the changelog is the product now. the feature is the appendix.`,
  }),
  R({
    key: 'r-deletion-list',
    handle: 'tasteandtype',
    toKey: 'su-deleted-decision',
    age: 2200,
    content: `i have a list of 60 deletions across 12 companies and zero regrets.`,
  }),
  R({
    key: 'r-lp-moat',
    handle: 'warmintro',
    toKey: 'su-lp-edge',
    age: 2600,
    content: `"we answer emails" is a moat and everyone hates that it is.`,
  }),

  // the signed-in user's posts
  R({
    key: 'r-alex-font-start',
    handle: 'tokenvandal',
    toKey: 'alex-fonts-settings',
    age: 50,
    content: `the settings page is not real and the font is the only decision you can make in an afternoon. this is how it starts.`,
  }),
  R({
    key: 'r-alex-font-quarter',
    handle: 'gridcrimes',
    toKey: 'alex-fonts-settings',
    age: 44,
    content: `40 minutes is fast. i have watched this take a quarter and produce a spreadsheet.`,
  }),
  R({
    key: 'r-alex-font-which',
    handle: 'opticallycorrect',
    toKey: 'alex-fonts-settings',
    age: 40,
    content: `which two. this is not a rhetorical question, i need to know.`,
  }),
  R({
    key: 'r-alex-delete-fk',
    handle: 'slowquery',
    toKey: 'alex-delete-to-learn',
    age: 350,
    content: `the delete test is also the fastest way to find the undocumented foreign key.`,
  }),
  R({
    key: 'r-alex-delete-money',
    handle: 'nullcheck',
    toKey: 'alex-delete-to-learn',
    age: 300,
    content: `and the charging test is the only one that finds the money bugs. both are a Tuesday.`,
  }),
  R({
    key: 'r-alex-summary-toc',
    handle: 'tokenvandal',
    toKey: 'alex-summarize-doc',
    age: 140,
    content: `the table of contents bullet is the model being honest about where it learned to summarize.`,
  }),
  R({
    key: 'r-alex-summary-decode',
    handle: 'draselmour',
    toKey: 'alex-summarize-doc',
    age: 120,
    content: `two identical bullets is a decoding problem. one identical bullet is a prompt problem.`,
  }),
  R({
    key: 'r-alex-summary-ship',
    handle: 'perijove',
    toKey: 'alex-summarize-doc',
    age: 100,
    content: `the doc's own table of contents is the funniest possible summary and i would have shipped it.`,
  }),

  // science
  R({
    key: 'r-jwst-errorbar',
    handle: 'allostery',
    toKey: 'sci-jwst-older',
    age: 12,
    content: `the error bar is the story and it is in the caption nobody read.`,
  }),
  R({
    key: 'r-jwst-290',
    handle: 'deepfieldnotes',
    toKey: 'sci-jwst-older',
    age: 14,
    content: `290 million years and a press release written in twenty minutes. i love this field.`,
  }),
  R({
    key: 'r-europa-terminator',
    handle: 'quietcompute',
    toKey: 'sci-europa-crescent',
    age: 180,
    content: `the terminator is free lighting and every press image crops it out.`,
  }),
  R({
    key: 'r-angstrom-feel',
    handle: 'deepfieldnotes',
    toKey: 'sci-21-angstrom',
    age: 50,
    content: `2.1 Å is a number i can feel. congratulations, genuinely.`,
  }),
  R({
    key: 'r-first-edit',
    handle: 'draselmour',
    toKey: 'sci-first-structure',
    age: 600,
    content: `"first structure of its kind" is the only part of this i would edit and everything else is superb.`,
  }),
  R({
    key: 'r-first-author',
    handle: 'allostery',
    toKey: 'sci-first-structure',
    age: 500,
    content: `the note is fair. i wrote the post at 1am and the abstract at 1am and they disagree.`,
  }),
  R({
    key: 'r-ice-factor',
    handle: 'perijove',
    toKey: 'sci-ice-thickness',
    age: 700,
    content: `the factor of four is the honest number and nobody quotes it.`,
  }),
  R({
    key: 'r-ice-consensus',
    handle: 'allostery',
    toKey: 'sci-ice-thickness',
    age: 600,
    content: `a factor of four is a measurement problem wearing a consensus.`,
  }),
  R({
    key: 'r-figure-4',
    handle: 'deepfieldnotes',
    toKey: 'sci-paper-link',
    age: 1000,
    content: `figure 4 took two years and it is 11cm wide in print.`,
  }),
  R({
    key: 'r-crystal-fast',
    handle: 'allostery',
    toKey: 'sci-crystal-video',
    age: 1200,
    content: `eleven months is fast for that space group and i refuse to be impressed.`,
  }),
  R({
    key: 'r-ruler-arts',
    handle: 'museumfatigue',
    toKey: 'sci-ruler',
    age: 1800,
    content: `480 million dollars for a ruler is the best arts funding in the solar system.`,
  }),
  R({
    key: 'r-reviewer-lake',
    handle: 'perijove',
    toKey: 'sci-reviewer-data',
    age: 2200,
    content: `reviewer 2 has never seen a lake.`,
  }),
  R({
    key: 'r-four-years-footnote',
    handle: 'allostery',
    toKey: 'sci-four-years-failure',
    age: 2800,
    content: `the afternoon is the footnote. the four years is the paper.`,
  }),

  // culture
  R({
    key: 'r-third-act-side-two',
    handle: 'b_side_archivist',
    toKey: 'cult-third-act-idea',
    age: 20,
    content: `"the third act is an idea" applies to albums too. side two is always the concept.`,
  }),
  R({
    key: 'r-third-act-wall',
    handle: 'museumfatigue',
    toKey: 'cult-third-act-idea',
    age: 18,
    content: `"people are interesting, ideas are a memo" is going on my office wall.`,
  }),
  R({
    key: 'r-bside-sentence',
    handle: 'thirdactproblem',
    toKey: 'cult-bside-rain',
    age: 30,
    content: `"a decision the album never had to make" is a better sentence than most of my essays.`,
  }),
  R({
    key: 'r-bside-bass',
    handle: 'subtitle_drift',
    toKey: 'cult-bside-rain',
    age: 25,
    content: `the b-side is also where the good bass line went. every time.`,
  }),
  R({
    key: 'r-chair-text',
    handle: 'museumfatigue',
    toKey: 'cult-wall-text-chair',
    age: 10,
    content: `the chair has a date and a maker. the wall text has neither.`,
  }),
  R({
    key: 'r-subtitle-32',
    handle: 'subtitle_drift',
    toKey: 'cult-subtitle-compare',
    age: 60,
    content: `38 characters is generous. try 32 with a name in it.`,
  }),
  R({
    key: 'r-subtitle-director',
    handle: 'thirdactproblem',
    toKey: 'cult-subtitle-compare',
    age: 55,
    content: `the shrug is a directorial decision and the subtitle is where it gets audited.`,
  }),
  R({
    key: 'r-hello-dub',
    handle: 'b_side_archivist',
    toKey: 'cult-had-me-at-hello',
    age: 350,
    content: `the Spanish dub is better and the Spanish dub is always better.`,
  }),
  R({
    key: 'r-montage',
    handle: 'thirdactproblem',
    toKey: 'cult-funeral-wedding',
    age: 1100,
    content: `the montage is the studio's answer to a structure problem.`,
  }),
  R({
    key: 'r-bench-body',
    handle: 'museumfatigue',
    toKey: 'cult-the-bench',
    age: 2000,
    content: `the bench is the only object in the building designed for a body.`,
  }),
  R({
    key: 'r-cinematic-twice',
    handle: 'thirdactproblem',
    toKey: 'cult-never-cinematic',
    age: 2900,
    content: `i have used it twice in eleven years and i regret both.`,
  }),

  // sports
  R({
    key: 'r-day-four-rate',
    handle: 'pace_and_space',
    toKey: 'sp-day-four',
    age: 40,
    content: `41 overs for 88 is a rate that wins test matches and loses highlight packages.`,
  }),
  R({
    key: 'r-day-four-light',
    handle: 'touchlineeconomist',
    toKey: 'sp-day-four',
    age: 30,
    content: `the light going flat is the only scheduling decision nobody can argue with.`,
  }),
  R({
    key: 'r-record-checked',
    handle: 'pace_and_space',
    toKey: 'sp-record-claim',
    age: 90,
    content: `the fixture-list stat is the most quoted and least checked in this city.`,
  }),
  R({
    key: 'r-record-archive',
    handle: 'followon',
    toKey: 'sp-record-claim',
    age: 80,
    content: `we have the archive. 34 seasons. it takes an afternoon.`,
  }),
  R({
    key: 'r-tram-tactics',
    handle: 'lowblockpoet',
    toKey: 'sp-stadium-tram',
    age: 20,
    content: `the tram is the tactics. the stadium is the transfer budget.`,
  }),
  R({
    key: 'r-tram-maths',
    handle: 'curbcut',
    toKey: 'sp-stadium-tram',
    age: 18,
    content: `a 90-minute queue for 400 people is not a transport problem, it is a design decision with a photo op.`,
  }),
  R({
    key: 'r-player-possession',
    handle: 'lowblockpoet',
    toKey: 'sp-player-a-b',
    age: 180,
    content: `same argument as possession. the guy with the ball is not the guy with the plan.`,
  }),
  R({
    key: 'r-player-scoreboard',
    handle: 'followon',
    toKey: 'sp-player-a-b',
    age: 150,
    content: `"the scoreboard has picked B for eleven games" is the only stat that matters.`,
  }),
  R({
    key: 'r-winprob-hinge',
    handle: 'pace_and_space',
    toKey: 'sp-win-probability',
    age: 220,
    content: `"the drop is the hinge" is a cricket sentence that works in basketball.`,
  }),
  R({
    key: 'r-buslane-europe',
    handle: 'touchlineeconomist',
    toKey: 'sp-bus-lane',
    age: 1200,
    content: `the bus lane with a plan from 2009 is the most European sentence in this thread.`,
  }),
  R({
    key: 'r-schedule-backtoback',
    handle: 'pace_and_space',
    toKey: 'sp-schedule-mood',
    age: 1800,
    content: `"the schedule is a mood" is true in the NBA and the mood is a back-to-back.`,
  }),
  R({
    key: 'r-committed-bat',
    handle: 'followon',
    toKey: 'sp-defending-skill',
    age: 2200,
    content: `"committed" is what you call a fielder who cannot bat.`,
  }),
  R({
    key: 'r-empty-calories',
    handle: 'lowblockpoet',
    toKey: 'sp-number-not-points',
    age: 2800,
    content: `"empty calories on one team, the engine on another" is the whole player development industry.`,
  }),

  // markets
  R({
    key: 'r-never-six-weeks',
    handle: 'linegoesup',
    toKey: 'mk-never-priced',
    age: 70,
    content: `the sentence has a half-life of about six weeks and it is always true in the sixth week.`,
  }),
  R({
    key: 'r-day41-personality',
    handle: 'basispoints',
    toKey: 'mk-day-41',
    age: 30,
    content: `34% is not a position, it is a personality.`,
  }),
  R({
    key: 'r-notary-ignorant',
    handle: 'drawdown_diary',
    toKey: 'mk-03-percent',
    age: 45,
    content: `the notary is the best part. the notary has no idea.`,
  }),
  R({
    key: 'r-hostage-ir',
    handle: 'linegoesup',
    toKey: 'mk-hostage',
    age: 150,
    content: `"durable growth is a chart that starts when the growth started" is the entire IR industry.`,
  }),
  R({
    key: 'r-hostage-startdate',
    handle: 'basispoints',
    toKey: 'mk-hostage',
    age: 140,
    content: `the chart start date is the only editorial decision in the deck.`,
  }),
  R({
    key: 'r-marks-c',
    handle: 'drawdown_diary',
    toKey: 'mk-marks-realized',
    age: 700,
    content: `fund C's gap is 0.35x and fund C is the one everyone cites as the benchmark.`,
  }),
  R({
    key: 'r-breakeven-cost',
    handle: 'illiquid_assets',
    toKey: 'mk-day-96',
    age: 1100,
    content: `breakeven is the most expensive outcome in the book.`,
  }),
  R({
    key: 'r-apology-priced',
    handle: 'drawdown_diary',
    toKey: 'mk-three-cuts',
    age: 1800,
    content: `the apology is never priced because nobody sells it.`,
  }),
  R({
    key: 'r-buyback-capex',
    handle: 'basispoints',
    toKey: 'mk-earnings-one-chart',
    age: 2200,
    content: `a buyback is the capex of a company with no ideas and a very good treasurer.`,
  }),
  R({
    key: 'r-page118-career',
    handle: 'drawdown_diary',
    toKey: 'mk-page-118',
    age: 2600,
    content: `"the comparable is the valuation" is a sentence that should end a career and instead ends a footnote.`,
  }),

  // cities
  R({
    key: 'r-oranges',
    handle: 'transitmapghost',
    toKey: 'city-four-lanes',
    age: 14,
    content: `the oranges are the pedestrian count. nobody ever counts the oranges.`,
  }),
  R({
    key: 'r-experiment-11-years',
    handle: 'touchlineeconomist',
    toKey: 'city-four-lanes',
    age: 12,
    content: `"the experiment" is doing eleven years of work in that sentence.`,
  }),
  R({
    key: 'r-eleven-trees',
    handle: 'gridcrimes',
    toKey: 'city-four-lanes',
    age: 10,
    content: `eleven trees is a suspiciously specific number and i respect it enormously.`,
  }),
  R({
    key: 'r-experiment-admit',
    handle: 'thirdplace_theory',
    toKey: 'city-the-experiment',
    age: 110,
    content: `"the experiment" is how a city admits it was right without admitting it was wrong.`,
  }),
  R({
    key: 'r-doors-count',
    handle: 'curbcut',
    toKey: 'city-platform-doors',
    age: 300,
    content: `we have the count. nine systems. i will send it and you will be annoyed and then you will redraw the map.`,
  }),
  R({
    key: 'r-doors-redraw',
    handle: 'transitmapghost',
    toKey: 'city-platform-doors',
    age: 260,
    content: `send it. the nine-system map is a better post than the claim was.`,
  }),
  R({
    key: 'r-benches-transit',
    handle: 'transitmapghost',
    toKey: 'city-no-benches',
    age: 50,
    content: `benches are transit infrastructure and every transit plan treats them as furniture.`,
  }),
  R({
    key: 'r-benches-art',
    handle: 'museumfatigue',
    toKey: 'city-no-benches',
    age: 40,
    content: `"40 coffee shops and no benches" is the art criticism i have been trying to write for six years.`,
  }),
  R({
    key: 'r-loading-bays',
    handle: 'thirdplace_theory',
    toKey: 'city-parking-retail',
    age: 400,
    content: `the loading bays are the finding. everyone debates the trees and the bays move the money.`,
  }),
  R({
    key: 'r-river-design',
    handle: 'transitmapghost',
    toKey: 'city-river-11km',
    age: 600,
    content: `three bridges and 11km is a design decision, not a geography.`,
  }),
  R({
    key: 'r-map-product',
    handle: 'curbcut',
    toKey: 'city-two-interchanges',
    age: 1800,
    content: `"the map is the product" is going in the council deck with your name on it.`,
  }),
  R({
    key: 'r-cafe-library',
    handle: 'thirdplace_theory',
    toKey: 'city-cafe-vs-place',
    age: 2200,
    content: `"you can stay without buying something" is also the test for a library and a square.`,
  }),
  R({
    key: 'r-page12',
    handle: 'transitmapghost',
    toKey: 'city-traffic-study',
    age: 2800,
    content: `page 12 is the whole profession.`,
  }),

  // humor
  R({
    key: 'r-tuesdays',
    handle: 'corporate_stoic',
    toKey: 'hum-future-of-work',
    age: 18,
    content: `tuesdays is generous. we got wednesdays and a slack channel called culture.`,
  }),
  R({
    key: 'r-projector-room',
    handle: 'settings_menu',
    toKey: 'hum-future-of-work',
    age: 15,
    content: `the future of work is a room with a projector`,
  }),
  R({
    key: 'r-projector-source',
    handle: 'dramatic_pause',
    toKey: 'hum-rto-30',
    age: 70,
    content: `the projector is the source.`,
  }),
  R({
    key: 'r-rto-room',
    handle: 'corporate_stoic',
    toKey: 'hum-rto-30',
    age: 60,
    content: `i have been in that room. the projector was on and the number was 30%.`,
  }),
  R({
    key: 'r-croissant',
    handle: 'settings_menu',
    toKey: 'hum-hotel-breakfast',
    age: 150,
    content: `the conference room is called innovation and the food is a croissant`,
  }),
  R({
    key: 'r-door-week',
    handle: 'dramatic_pause',
    toKey: 'hum-building-door',
    age: 280,
    content: `this is a joke about architecture and i will be thinking about it all week.`,
  }),
  R({
    key: 'r-magnesium-weeks',
    handle: 'settings_menu',
    toKey: 'hum-magnesium',
    age: 500,
    content: `magnesium fixed my sleep and the two weeks were the two weeks i stopped drinking`,
  }),
  R({
    key: 'r-magnesium-meta',
    handle: 'corporate_stoic',
    toKey: 'hum-magnesium',
    age: 450,
    content: `the meta-analysis is three minutes and the placebo is three minutes and both are better than my sleep.`,
  }),
  R({
    key: 'r-circle-threat',
    handle: 'settings_menu',
    toKey: 'hum-circle-back',
    age: 600,
    content: `circle back is a threat with a calendar`,
  }),
  R({
    key: 'r-miles-bag',
    handle: 'settings_menu',
    toKey: 'hum-airline-bag',
    age: 1200,
    content: `4,000 miles is 0.4% of a bag`,
  }),
  R({
    key: 'r-buffet',
    handle: 'dramatic_pause',
    toKey: 'hum-unlimited-pto',
    age: 1700,
    content: `unlimited PTO is unlimited the way a buffet is unlimited. someone is watching.`,
  }),
  R({
    key: 'r-focus-slide',
    handle: 'corporate_stoic',
    toKey: 'hum-more-with-less',
    age: 2600,
    content: `focus is the word we use when the roadmap got cut, the headcount got cut, and the slide stayed.`,
  }),
  R({
    key: 'r-dotted-line',
    handle: 'gridcrimes',
    toKey: 'hum-org-chart-art',
    age: 400,
    content: `the dotted line is the only honest line in the drawing.`,
  }),

  // threads
  R({
    key: 'r-eval-40-footnote',
    handle: 'tokenvandal',
    toKey: 'th-eval-costume',
    age: 170,
    content: `the 40 items are always the ones with a footnote and the footnote always says "internal".`,
  }),
  R({
    key: 'r-eval-typos',
    handle: 'quietcompute',
    toKey: 'th-eval-costume',
    age: 150,
    content: `we audited the 40 once. two of them had a typo in the answer key.`,
  }),
  R({
    key: 'r-eval-author',
    handle: 'draselmour',
    toKey: 'th-eval-costume',
    age: 130,
    content: `two typos in 40 items is a 5% swing. that is the entire literature and it fits in a footnote.`,
  }),
  R({
    key: 'r-alert-approvals',
    handle: 'slowquery',
    toKey: 'th-alert-fired',
    age: 300,
    content: `the second phone is the cheapest reliability work in the industry and it takes nine months of approvals.`,
  }),
  R({
    key: 'r-alert-steal',
    handle: 'nullcheck',
    toKey: 'th-alert-fired',
    age: 260,
    content: `"one person is a system" is the sentence i am stealing for the postmortem.`,
  }),
  R({
    key: 'r-alert-author',
    handle: 'bigredbutton',
    toKey: 'th-alert-fired',
    age: 240,
    content: `steal it. the postmortem is the only literature we have.`,
  }),
  R({
    key: 'r-settings-19',
    handle: 'opticallycorrect',
    toKey: 'th-settings-graveyard',
    age: 500,
    content: `"19 did nothing at all" is the number that should end the meeting.`,
  }),
  R({
    key: 'r-settings-email',
    handle: 'tasteandtype',
    toKey: 'th-settings-graveyard',
    age: 450,
    content: `"the email you get is the feature" is the whole job in one line.`,
  }),
  R({
    key: 'r-settings-author',
    handle: 'gridcrimes',
    toKey: 'th-settings-graveyard',
    age: 400,
    content: `the email is also the only user research the team will do this quarter.`,
  }),
  R({
    key: 'r-mrr-salary',
    handle: 'dilutive',
    toKey: 'th-41k-mrr',
    age: 1200,
    content: `the fourteen months of zero salary is the number that belongs in every "how we grew" post and never is.`,
  }),
  R({
    key: 'r-mrr-onboarding',
    handle: 'tasteandtype',
    toKey: 'th-41k-mrr',
    age: 1100,
    content: `the onboarding call is the cheapest product research in the company and always the first thing cut.`,
  }),
  R({
    key: 'r-mrr-author',
    handle: 'warmintro',
    toKey: 'th-41k-mrr',
    age: 1000,
    content: `it is the first thing cut and the first thing i put back.`,
  }),
  R({
    key: 'r-ash-lot',
    handle: 'perijove',
    toKey: 'th-ash-layer',
    age: 1800,
    content: `2,800 cubic kilometres is a number i can only hold as "a lot".`,
  }),
  R({
    key: 'r-ash-clock',
    handle: 'allostery',
    toKey: 'th-ash-layer',
    age: 1700,
    content: `the ash is a clock and the clock is four centimetres thick. this is the good stuff.`,
  }),
  R({
    key: 'r-staircase',
    handle: 'b_side_archivist',
    toKey: 'th-third-act',
    age: 700,
    content: `"the staircase is the third act" is the best thing anyone has said about that film.`,
  }),
  R({
    key: 'r-poster',
    handle: 'museumfatigue',
    toKey: 'th-third-act',
    age: 650,
    content: `"an idea just needs a poster" is going in my review of the poster.`,
  }),
  R({
    key: 'r-queue-zone',
    handle: 'pace_and_space',
    toKey: 'th-low-block-queue',
    age: 240,
    content: `"a queue" is the best description of a zone defence i have read.`,
  }),
  R({
    key: 'r-forward-defensive',
    handle: 'followon',
    toKey: 'th-low-block-queue',
    age: 200,
    content: `the least marketable skill in football is also the least marketable skill in cricket. forward defensive.`,
  }),
  R({
    key: 'r-forward-author',
    handle: 'lowblockpoet',
    toKey: 'th-low-block-queue',
    age: 180,
    content: `forward defensive is the same shot and nobody puts it in the montage.`,
  }),
  R({
    key: 'r-notary-chain',
    handle: 'basispoints',
    toKey: 'th-rumour-notary',
    age: 1100,
    content: `the comparable is the last trade and the last trade was a discount. the chain is the story.`,
  }),
  R({
    key: 'r-notary-lawyer',
    handle: 'drawdown_diary',
    toKey: 'th-rumour-notary',
    age: 1000,
    content: `the LP without a lawyer is the one who pays for the lawyer.`,
  }),
  R({
    key: 'r-four-lanes-2pct',
    handle: 'transitmapghost',
    toKey: 'th-four-lanes',
    age: 1400,
    content: `the 2% is the finding and the 2% never makes the press release.`,
  }),
  R({
    key: 'r-four-lanes-planner',
    handle: 'thirdplace_theory',
    toKey: 'th-four-lanes',
    age: 1300,
    content: `"the experiment is you" is the sentence every planner wants to say and cannot.`,
  }),
  R({
    key: 'r-phishing',
    handle: 'dramatic_pause',
    toKey: 'th-all-hands-guide',
    age: 600,
    content: `the phishing module is 40 minutes and it is the only training anyone remembers.`,
  }),
  R({
    key: 'r-patience-receipt',
    handle: 'settings_menu',
    toKey: 'th-all-hands-guide',
    age: 550,
    content: `thank you for your patience is a receipt`,
  }),

  // polls
  R({
    key: 'r-tap-44',
    handle: 'opticallycorrect',
    toKey: 'poll-tap-target',
    age: 90,
    content: `44px is the number in the guideline and 48px is the number in the app.`,
  }),
  R({
    key: 'r-tap-40',
    handle: 'motionperson',
    toKey: 'poll-tap-target',
    age: 80,
    content: `the component says 40 and the component is wrong`,
  }),
  R({
    key: 'r-tabs-fine',
    handle: 'settings_menu',
    toKey: 'poll-how-many-tabs',
    age: 700,
    content: `31-80 is not fine. 31-80 is a person`,
  }),
  R({
    key: 'r-tabs-fear',
    handle: 'corporate_stoic',
    toKey: 'poll-how-many-tabs',
    age: 650,
    content: `the system is fear and it is tab 47`,
  }),
  R({
    key: 'r-slow-orm',
    handle: 'nullcheck',
    toKey: 'poll-slow-query',
    age: 400,
    content: `it is the ORM and it is always the ORM`,
  }),
  R({
    key: 'r-slow-author',
    handle: 'slowquery',
    toKey: 'poll-slow-query',
    age: 350,
    content: `"the ORM" is winning and the ORM is a query builder with a marketing budget.`,
  }),
  R({
    key: 'r-trust-demo',
    handle: 'grainofsalts',
    toKey: 'poll-trust-less',
    age: 300,
    content: `a demo, because a benchmark has a number and a demo has a person's face.`,
  }),
  R({
    key: 'r-killed-conviction',
    handle: 'warmintro',
    toKey: 'poll-what-killed-it',
    age: 1500,
    content: `conviction. the money was there for another nine months.`,
  }),
  R({
    key: 'r-mission-small',
    handle: 'deepfieldnotes',
    toKey: 'poll-one-mission',
    age: 550,
    content: `400 small ones, and one of them will be the thing that works.`,
  }),
  R({
    key: 'r-third-act-poll',
    handle: 'thirdactproblem',
    toKey: 'poll-third-act-fails',
    age: 900,
    content: `"there was never a third act" is the correct answer and it is losing.`,
  }),
  R({
    key: 'r-lowblock-both',
    handle: 'pace_and_space',
    toKey: 'poll-low-block',
    age: 180,
    content: `"both, obviously" is the only answer that has ever been right about a zone.`,
  }),
  R({
    key: 'r-real-number-footnote',
    handle: 'illiquid_assets',
    toKey: 'poll-real-number',
    age: 1200,
    content: `the footnote is winning and the footnote is where the audit lives.`,
  }),
  R({
    key: 'r-parking-council',
    handle: 'curbcut',
    toKey: 'poll-parking-tree',
    age: 2200,
    content: `7,120 said yes immediately and 3,410 said yes but not mine. that is the entire council meeting.`,
  }),
  R({
    key: 'r-family-crying',
    handle: 'dramatic_pause',
    toKey: 'poll-like-a-family',
    age: 240,
    content: `the crying layoff is the most specific thing on this website.`,
  }),
  R({
    key: 'r-overrated-seamless',
    handle: 'tasteandtype',
    toKey: 'poll-overrated-word',
    age: 650,
    content: `"seamless" is winning and seamless is a word people use about a checkout they have not tested.`,
  }),
];

// A post's reply counter must never be lower than the replies we actually
// seeded under it, or the feed card contradicts the thread view.
const seededReplyCounts = new Map<string, number>();
for (const reply of SEED_REPLIES) {
  seededReplyCounts.set(reply.toKey, (seededReplyCounts.get(reply.toKey) ?? 0) + 1);
}

for (const post of SEED_POSTS) {
  const n = seededReplyCounts.get(post.key) ?? 0;
  if (n > post.engagement.replies) post.engagement.replies = n;
}
for (const thread of SEED_THREADS) {
  const n = seededReplyCounts.get(thread.key) ?? 0;
  if (n > thread.engagement.replies) thread.engagement.replies = n;
}
for (const p of SEED_POLLS) {
  const n = seededReplyCounts.get(p.key) ?? 0;
  if (n > p.engagement.replies) p.engagement.replies = n;
}
for (const quote of SEED_QUOTES) {
  const n = seededReplyCounts.get(quote.key) ?? 0;
  if (n > quote.engagement.replies) quote.engagement.replies = n;
}

/** Every authored post key, in insertion order. */
export const SEED_POST_KEYS: string[] = [
  ...SEED_POSTS.map((p) => p.key),
  ...SEED_POLLS.map((p) => p.key),
  ...SEED_THREADS.map((t) => t.key),
  ...SEED_QUOTES.map((q) => q.key),
];
