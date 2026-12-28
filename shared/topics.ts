export type TopicSlug =
  | 'ai'
  | 'engineering'
  | 'design'
  | 'startups'
  | 'science'
  | 'culture'
  | 'sports'
  | 'markets'
  | 'cities'
  | 'humor';

export interface TopicMeta {
  id: number;
  slug: TopicSlug;
  label: string;
  description: string;
  halfLifeHours: number;
  hashtags: string[];
  accent: string;
}

export const TOPIC_LIST: readonly TopicMeta[] = [
  {
    id: 0,
    slug: 'ai',
    label: 'AI & ML',
    description: 'Model drops, eval skepticism, inference math, and agent reality checks.',
    halfLifeHours: 7,
    hashtags: ['ai', 'llm', 'evals', 'ml', 'agents', 'inference'],
    accent: '#0F70F5',
  },
  {
    id: 1,
    slug: 'engineering',
    label: 'Engineering',
    description: 'Systems bugs, SQLite tricks, latency stories, and hard-won postmortems.',
    halfLifeHours: 14,
    hashtags: ['engineering', 'systems', 'sqlite', 'rust', 'typescript', 'perf'],
    accent: '#1E6091',
  },
  {
    id: 2,
    slug: 'design',
    label: 'Design',
    description: 'Typography, interfaces, tactile details, and quiet craft critiques.',
    halfLifeHours: 18,
    hashtags: ['design', 'typography', 'ui', 'ux', 'craft', 'css'],
    accent: '#9A3412',
  },
  {
    id: 3,
    slug: 'startups',
    label: 'Startups',
    description: 'Bootstrapping, shipping fast, pricing lessons, and founder honesty.',
    halfLifeHours: 12,
    hashtags: ['startups', 'indie', 'saas', 'shipping', 'founders', 'product'],
    accent: '#007A54',
  },
  {
    id: 4,
    slug: 'science',
    label: 'Science & Space',
    description: 'Orbital mechanics, biology papers, climate hardware, and weird physics.',
    halfLifeHours: 36,
    hashtags: ['science', 'space', 'physics', 'biology', 'energy', 'climate'],
    accent: '#2D6A4F',
  },
  {
    id: 5,
    slug: 'culture',
    label: 'Film & Culture',
    description: 'Cinema craft, books, albums, media criticism, and internet history.',
    halfLifeHours: 24,
    hashtags: ['film', 'cinema', 'books', 'music', 'culture', 'writing'],
    accent: '#7C2D12',
  },
  {
    id: 6,
    slug: 'sports',
    label: 'Sports & F1',
    description: 'Telemetry, tactics, late-game swings, and unapologetic rivalry.',
    halfLifeHours: 6,
    hashtags: ['f1', 'football', 'tactics', 'nba', 'cricket', 'sports'],
    accent: '#B91C1C',
  },
  {
    id: 7,
    slug: 'markets',
    label: 'Markets',
    description: 'Macro charts, earnings teardowns, supply chains, and incentives.',
    halfLifeHours: 8,
    hashtags: ['markets', 'macro', 'finance', 'econ', 'semis', 'earnings'],
    accent: '#374151',
  },
  {
    id: 8,
    slug: 'cities',
    label: 'Cities & Transit',
    description: 'Trains, street geometry, housing math, and walkable neighborhoods.',
    halfLifeHours: 28,
    hashtags: ['cities', 'transit', 'urbanism', 'architecture', 'rail', 'housing'],
    accent: '#155E75',
  },
  {
    id: 9,
    slug: 'humor',
    label: 'Humor',
    description: 'Dry observations, oddly specific complaints, and late-night brainworms.',
    halfLifeHours: 10,
    hashtags: ['humor', 'shitpost', 'coffee', 'relatable', 'memes', 'internet'],
    accent: '#9A5B00',
  },
] as const;

export const TOPIC_MAP: ReadonlyMap<string, TopicMeta> = new Map(
  TOPIC_LIST.map((t) => [t.slug, t]),
);

export const TOPIC_SLUGS: readonly TopicSlug[] = TOPIC_LIST.map((t) => t.slug);
