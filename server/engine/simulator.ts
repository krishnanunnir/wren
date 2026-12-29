import type { DatabaseSync } from 'node:sqlite';
import type {
  CodeCard,
  Id,
  LinkCard,
  MediaItem,
  Post,
  PostCounts,
  SSEEvent,
} from '../../shared/types.ts';
import { TOPIC_MAP } from '../../shared/topics.ts';
import { getAppState, getCurrentUserId, getDb, setAppState } from '../db/connection.ts';
import { hydratePosts } from '../db/hydrate.ts';
import { sseHub } from './sse.ts';

// ============================================================
// Classification (content bible §5.5.2)
// ============================================================

export type Intent =
  | 'question'
  | 'hot_take'
  | 'announcement'
  | 'joke'
  | 'observation'
  | 'vent'
  | 'link'
  | 'reply';

export type Archetype = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7';

export interface ClassifiedPost {
  topics: string[];
  primaryTopic: string;
  interests: string[];
  intent: Intent;
  specificity: number;
  tone: 'positive' | 'negative' | 'neutral';
  entities: string[];
  numbers: string[];
  phrase: string | null;
  length: number;
  score: number;
}

interface LexiconEntry {
  strong: string[];
  medium: string[];
}

const LEXICON: Record<string, LexiconEntry> = {
  ai: {
    strong: ['llm', 'evals', 'eval', 'token', 'tokens', 'inference', 'prompt', 'prompts', 'fine-tune', 'finetune', 'agent', 'agents', 'gpu', 'context window', 'rag'],
    medium: ['model', 'models', 'benchmark', 'hallucination', 'embedding', 'transformer', 'quantize', 'sampling'],
  },
  engineering: {
    strong: ['deploy', 'deployed', 'latency', 'postgres', 'index', 'refactor', 'incident', 'on-call', 'migration', 'sqlite', 'p99', 'rollback'],
    medium: ['bug', 'api', 'server', 'cache', 'queue', 'test', 'tests', 'database', 'throughput', 'timeout', 'cron'],
  },
  design: {
    strong: ['kerning', 'spacing', 'typeface', 'contrast', 'tap target', 'grid', 'motion', 'onboarding', 'typography', 'optical'],
    medium: ['ui', 'ux', 'component', 'layout', 'icon', 'accessible', 'prototype', 'modal', 'empty state', 'css'],
  },
  startups: {
    strong: ['mrr', 'arr', 'churn', 'runway', 'seed round', 'founder', 'founders', 'pricing', 'launch', 'launched', 'shipped'],
    medium: ['revenue', 'hire', 'hired', 'vc', 'product', 'growth', 'customer', 'customers', 'roadmap', 'indie'],
  },
  science: {
    strong: ['preprint', 'telescope', 'crystal', 'sample', 'orbit', 'species', 'dataset', 'beam time', 'radar', 'glacier'],
    medium: ['paper', 'study', 'research', 'lab', 'experiment', 'result', 'physics', 'biology', 'climate', 'mission'],
  },
  culture: {
    strong: ['film', 'album', 'novel', 'museum', 'translation', 'director', 'lyric', 'b-side', 'cinema', 'third act'],
    medium: ['book', 'art', 'music', 'show', 'review', 'writing', 'scene', 'rewatched', 'subtitled'],
  },
  sports: {
    strong: ['xg', 'tactics', 'transfer', 'innings', 'possession', 'low block', 'overs', 'wicket', 'subs', 'starters'],
    medium: ['match', 'season', 'team', 'player', 'coach', 'game', 'league', 'score', 'f1', 'stadium'],
  },
  markets: {
    strong: ['yield', 'spread', 'valuation', 'basis point', 'basis points', 'earnings', 'liquidity', 'rate cut', '10y', 'bp', 'mark'],
    medium: ['stock', 'bond', 'market', 'markets', 'price', 'portfolio', 'trade', 'footnote', 'macro', 'semis'],
  },
  cities: {
    strong: ['transit', 'zoning', 'parking', 'pedestrian', 'bike lane', 'bus', 'housing', 'interchange', 'tram', 'crossing'],
    medium: ['street', 'city', 'walk', 'commute', 'neighborhood', 'rent', 'traffic', 'platform', 'urbanism', 'rail'],
  },
  humor: {
    strong: ['lmao', 'genuinely', 'landlord', 'meeting', 'meetings', 'corporate', 'monday', 'dentist', 'coworking', 'co-working'],
    medium: ['funny', 'joke', 'honestly', 'wild', 'define', 'sir', 'neighbour', 'neighbor'],
  },
};

const INTEREST_LEXICON: Record<string, string[]> = {
  coffee: ['espresso', 'pour-over', 'pour over', 'grinder', 'beans', 'aeropress', 'roast', 'latte', 'brewing', 'burr', 'v60'],
  sleep: ['sleep', 'insomnia', '3am', 'tired', 'melatonin', 'awake', 'nap'],
  weather: ['rain', 'raining', 'heat', 'cold', 'snow', 'humid', 'storm', 'fog'],
  food: ['cooking', 'recipe', 'dinner', 'restaurant', 'bread', 'sourdough', 'lunch', 'kitchen'],
  travel: ['flight', 'airport', 'hotel', 'trip', 'train', 'boarding', 'jet lag', 'customs'],
  'work-dread': ['standup', 'manager', 'deadline', 'burnout', 'performance review', 'back to back', 'slack'],
};

/** Off-taxonomy interests live under a real cluster, like real Twitter. */
const INTEREST_CLUSTER: Record<string, string> = {
  coffee: 'humor',
  sleep: 'humor',
  'work-dread': 'humor',
  weather: 'cities',
  food: 'culture',
  travel: 'cities',
};

const POSITIVE = ['love', 'great', 'good', 'happy', 'shipped', 'worked', 'better', 'nice', 'congrats', 'beautiful', 'excited', 'finally'];
const NEGATIVE = ['hate', 'tired', 'sick of', "can't", 'cannot', 'awful', 'worst', 'broken', 'failed', 'annoying', 'frustrating'];

const STOPWORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'from', 'have', 'been', 'they', 'them', 'there', 'their', 'about',
  'which', 'would', 'could', 'should', 'because', 'after', 'before', 'into', 'than', 'then', 'when',
  'what', 'just', 'like', 'some', 'only', 'also', 'very', 'much', 'more', 'most', 'over', 'under',
  'today', 'tonight', 'still', 'again', 'here', 'where', 'every', 'everything', 'something', 'nothing',
  'someone', 'anyone', 'people', 'think', 'thought', 'really', 'going', 'want', 'know', 'make', 'made',
  'says', 'said', 'does', 'did', 'doing', 'your', 'you', 'our', 'his', 'her', 'its',
]);

/**
 * Words that make a bad `{thing}` or `{phrase}`: articles, pronouns and the
 * past-tense verbs that dominate posting. A slot filled with "shipped" reads
 * like a parser, not a person.
 */
const CONTENT_STOP = new Set([
  ...STOPWORDS,
  'shipped', 'ship', 'dropped', 'drop', 'started', 'start', 'works', 'work', 'working',
  'running', 'runs', 'bought', 'built', 'makes', 'went', 'gone', 'puts', 'takes', 'took',
  'gives', 'gave', 'looks', 'looked', 'needs', 'needed', 'using', 'used', 'being',
  'having', 'will', 'would', 'could', 'should', 'might', 'must', 'nor', 'yet', 'without',
  'shouldn', 'wouldn', 'didn', 'doesn', 'isn', 'aren', 'wasn', 'weren', 'couldn',
  'before', 'afterwards', 'later', 'earlier', 'almost', 'nearly', 'instead', 'actually',
  'probably', 'maybe', 'literally', 'basically', 'pretty', 'quite', 'rather', 'enough',
  'weeks', 'hours', 'minutes', 'years', 'months', 'days',
  'cannot', 'cant', 'dont', 'doesnt', 'didnt', 'wont', 'isnt', 'arent', 'wasnt', 'werent',
  'couldnt', 'wouldnt', 'shouldnt', 'havent', 'hasnt', 'hadnt', 'im', 'ive', 'youre',
  'theyre', 'thats', 'whats', 'lets', 'gonna', 'wanna', 'gotta', 'cannot.', 'right',
]);

const NON_NOUN = new Set([
  'overrated', 'underrated', 'overhyped', 'amazing', 'terrible', 'awesome', 'great',
  'better', 'worse', 'best', 'worst', 'honest', 'wrong', 'right', 'weird', 'strange',
  'important', 'obvious', 'simple', 'complicated', 'difficult', 'expensive', 'cheap',
  'beautiful', 'ugly', 'boring', 'interesting', 'useless', 'helpful', 'normal', 'insane',
]);

const VERBISH = new Set([
  'opened', 'opening', 'closed', 'closing', 'launched', 'deployed', 'finished', 'fixed',
  'broken', 'changed', 'moved', 'worked', 'failed', 'landed', 'turned', 'looked', 'asked',
  'called', 'picked', 'posted', 'wrote', 'written', 'seen', 'matters', 'became', 'become',
  'wanted', 'needed', 'talked', 'walked', 'played', 'bought', 'brought', 'thought', 'caught',
  'slept', 'spent', 'stood', 'held', 'kept', 'left', 'felt', 'knew', 'known', 'gotten',
  'happening', 'happened', 'learning', 'learned', 'thinking', 'waiting', 'trying', 'using',
]);

function isContentWord(word: string): boolean {
  const lower = word.toLowerCase();
  if (lower.length < 4) return false;
  if (CONTENT_STOP.has(lower)) return false;
  if (VERBISH.has(lower)) return false;
  if (NON_NOUN.has(lower)) return false;
  return /^[\p{L}][\p{L}\p{N}'-]*$/u.test(word);
}

function countPhrase(haystack: string, needle: string): number {
  if (!needle) return 0;
  let hits = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return hits;
    hits += 1;
    from = at + needle.length;
    if (hits > 6) return hits;
  }
}

function scoreTopics(content: string): { topics: string[]; interests: string[]; confidence: number } {
  const lower = ` ${content.toLowerCase()} `;
  const scores: { slug: string; score: number }[] = [];

  for (const [slug, entry] of Object.entries(LEXICON)) {
    let score = 0;
    for (const term of entry.strong) score += countPhrase(lower, term) * 3;
    for (const term of entry.medium) score += countPhrase(lower, term);
    const meta = TOPIC_MAP.get(slug);
    if (meta) {
      for (const tag of meta.hashtags) {
        if (lower.includes(`#${tag}`) || lower.includes(` ${tag} `)) score += 2;
      }
    }
    if (score > 0) scores.push({ slug, score });
  }

  const interests: string[] = [];
  for (const [slug, terms] of Object.entries(INTEREST_LEXICON)) {
    if (terms.some((term) => lower.includes(term))) interests.push(slug);
  }

  scores.sort((a, b) => b.score - a.score);
  const topics = scores.slice(0, 3).map((entry) => entry.slug);

  for (const interest of interests) {
    const cluster = INTEREST_CLUSTER[interest];
    if (cluster && !topics.includes(cluster) && topics.length < 3) topics.push(cluster);
  }

  if (topics.length === 0) return { topics: [], interests, confidence: 0 };
  const best = scores[0]?.score ?? 1;
  return { topics, interests, confidence: best / (best + 2) };
}

function detectIntent(content: string, topics: string[]): Intent {
  const text = content.trim();
  const lower = text.toLowerCase();
  if (/\?\s*$/.test(text) || /^(how|why|what|should|does|can|is|are|do)\b/i.test(text)) return 'question';
  if (/\b(shipped|launching|launched|built|just released|we made|just shipped|released)\b/.test(lower)) return 'announcement';
  if (/\b(overrated|underrated|worst|best|never|should be|hot take|unpopular|overhyped)\b/.test(lower)) return 'hot_take';
  if (/\b(hate|tired|sick of|cannot|can't|frustrat|annoying|exhausted)\b/.test(lower)) return 'vent';
  if (/\b(https?:\/\/|www\.)\S+/.test(lower)) return 'link';
  if (text.length < 90 && !/\d/.test(text) && (topics.includes('humor') || /\b(lol|lmao|haha|define|sir|genuinely|honestly)\b/.test(lower))) {
    return 'joke';
  }
  return 'observation';
}

function detectTone(content: string): 'positive' | 'negative' | 'neutral' {
  const lower = content.toLowerCase();
  let score = 0;
  for (const word of POSITIVE) if (lower.includes(word)) score += 1;
  for (const word of NEGATIVE) if (lower.includes(word)) score -= 1;
  if (score > 0) return 'positive';
  if (score < 0) return 'negative';
  return 'neutral';
}

function extractEntities(content: string): string[] {
  const words = content.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const word of words) {
    if (word.length < 5 || !isContentWord(word)) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= 4) break;
  }
  return out;
}

function extractPhrase(content: string): string | null {
  const quoted = content.match(/["“']([^"”']{4,48})["”']/);
  if (quoted) return quoted[1].trim();

  const words = content.replace(/\s+/g, ' ').trim().split(' ');
  let best: string[] = [];
  let run: string[] = [];
  for (const word of words) {
    const clean = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'-]+$/gu, '');
    if (clean.length > 0 && isContentWord(clean)) {
      run.push(clean);
      if (run.length > 6) run.shift();
      if (run.length > best.length) best = run.slice();
    } else {
      run = [];
    }
  }

  if (best.length < 2) return null;
  const phrase = best.slice(0, 5).join(' ');
  return phrase.length >= 8 ? phrase : null;
}

function extractNumbers(content: string): string[] {
  const out: string[] = [];
  for (const match of content.matchAll(/\b\d+(?:[.,]\d+)?\s*(?:%|x|ms|s|bp|k|m|b|rps|minutes|hours|days|grams|g)?\b/gi)) {
    const value = match[0].trim();
    if (value.length <= 12) out.push(value);
    if (out.length >= 3) break;
  }
  return out;
}

function specificityOf(content: string, entities: string[], numbers: string[], phrase: string | null): number {
  const hasNumber = numbers.length > 0 ? 1 : 0;
  const hasProper = /\b[A-Z][a-z]{2,}\b/.test(content.replace(/^[^A-Za-z]/, '')) ? 1 : 0;
  const hasQuoted = phrase !== null && content.includes(phrase) ? 1 : 0;
  const entityWeight = entities.length >= 2 ? 1 : entities.length === 1 ? 0.5 : 0;
  return Math.min(1, 0.4 * hasNumber + 0.3 * hasProper + 0.3 * hasQuoted + 0.1 * entityWeight);
}

export function classifyPost(content: string): ClassifiedPost {
  const { topics, interests, confidence } = scoreTopics(content);
  const intent = detectIntent(content, topics);
  const entities = extractEntities(content);
  const numbers = extractNumbers(content);
  const phrase = extractPhrase(content);
  const specificity = specificityOf(content, entities, numbers, phrase);
  const primaryTopic = topics[0] ?? interests[0] ?? 'humor';
  const length = content.trim().length;
  const lengthFit = length >= 40 && length <= 220 ? 1 : length < 40 ? 0.5 : 0.7;

  const score =
    0.3 * confidence +
    0.2 * specificity +
    0.2 * lengthFit +
    0.15 * (intent === 'question' ? 1 : 0) +
    0.15 * (intent === 'hot_take' ? 1 : 0);

  return {
    topics: topics.length > 0 ? topics : ['humor'],
    primaryTopic,
    interests,
    intent,
    specificity,
    tone: detectTone(content),
    entities,
    numbers,
    phrase,
    length,
    score: Math.min(1, score),
  };
}

/** Hashtags win over the lexicon: they are explicit author intent. */
export function deriveTopics(content: string): string[] {
  const lower = content.toLowerCase();
  const fromHashtags: string[] = [];
  for (const meta of TOPIC_MAP.values()) {
    for (const tag of meta.hashtags) {
      if (lower.includes(`#${tag}`)) {
        if (!fromHashtags.includes(meta.slug)) fromHashtags.push(meta.slug);
        break;
      }
    }
  }
  const merged = [...fromHashtags];
  for (const topic of classifyPost(content).topics) {
    if (!merged.includes(topic)) merged.push(topic);
  }
  return merged.slice(0, 3);
}

// ============================================================
// Routing (content bible §5.5.3)
// ============================================================

interface Route {
  primary: string;
  secondary: string[];
  likers: string[];
}

const ROUTES: Record<string, Route> = {
  ai: { primary: 'draselmour', secondary: ['tokenvandal', 'quietcompute'], likers: ['grainofsalts', 'perijove', 'nullcheck'] },
  engineering: { primary: 'nullcheck', secondary: ['slowquery', 'bigredbutton'], likers: ['tokenvandal', 'quietcompute', 'ramen_profitable'] },
  design: { primary: 'gridcrimes', secondary: ['opticallycorrect', 'motionperson'], likers: ['tasteandtype', 'curbcut', 'motionperson'] },
  startups: { primary: 'warmintro', secondary: ['dilutive', 'ramen_profitable'], likers: ['tasteandtype', 'linegoesup', 'corporate_stoic'] },
  science: { primary: 'perijove', secondary: ['deepfieldnotes', 'allostery'], likers: ['draselmour', 'museumfatigue', 'curbcut'] },
  culture: { primary: 'thirdactproblem', secondary: ['b_side_archivist', 'subtitle_drift'], likers: ['museumfatigue', 'dramatic_pause', 'opticallycorrect'] },
  sports: { primary: 'pace_and_space', secondary: ['lowblockpoet', 'followon'], likers: ['touchlineeconomist', 'linegoesup', 'bigredbutton'] },
  markets: { primary: 'basispoints', secondary: ['illiquid_assets', 'drawdown_diary'], likers: ['linegoesup', 'dilutive', 'quietcompute'] },
  cities: { primary: 'curbcut', secondary: ['transitmapghost', 'thirdplace_theory'], likers: ['touchlineeconomist', 'gridcrimes', 'deepfieldnotes'] },
  humor: { primary: 'dramatic_pause', secondary: ['settings_menu', 'corporate_stoic'], likers: ['linegoesup', 'b_side_archivist', 'warmintro'] },
  coffee: { primary: 'settings_menu', secondary: ['dramatic_pause'], likers: ['museumfatigue', 'warmintro'] },
  sleep: { primary: 'dramatic_pause', secondary: ['drawdown_diary'], likers: ['allostery', 'bigredbutton'] },
  'work-dread': { primary: 'corporate_stoic', secondary: ['bigredbutton', 'dramatic_pause'], likers: ['warmintro', 'linegoesup'] },
  weather: { primary: 'curbcut', secondary: ['transitmapghost'], likers: ['followon', 'dramatic_pause'] },
  food: { primary: 'b_side_archivist', secondary: ['settings_menu'], likers: ['warmintro', 'museumfatigue'] },
  travel: { primary: 'transitmapghost', secondary: ['touchlineeconomist'], likers: ['subtitle_drift', 'perijove'] },
};

const PERSONA_ARCHETYPES: Record<string, Archetype[]> = {
  slowquery: ['A1', 'A5'],
  curbcut: ['A1', 'A4'],
  deepfieldnotes: ['A1', 'A5'],
  draselmour: ['A2', 'A1'],
  opticallycorrect: ['A2', 'A6'],
  basispoints: ['A2', 'A6'],
  dramatic_pause: ['A3', 'A5'],
  settings_menu: ['A3', 'A1'],
  linegoesup: ['A3', 'A5'],
  tasteandtype: ['A4', 'A2'],
  perijove: ['A4', 'A1'],
  dilutive: ['A4', 'A6'],
  bigredbutton: ['A5', 'A2'],
  tokenvandal: ['A5', 'A2'],
  warmintro: ['A5', 'A4'],
  pace_and_space: ['A6', 'A1'],
  gridcrimes: ['A6', 'A2'],
  grainofsalts: ['A6', 'A3'],
  thirdactproblem: ['A7', 'A2'],
  museumfatigue: ['A7', 'A3'],
  illiquid_assets: ['A7', 'A2'],
};

// ============================================================
// Reply banks (content bible §5.5.5)
// ============================================================

const TOPIC_BANK: Record<string, Partial<Record<Archetype, string[]>>> = {
  ai: {
    A1: [
      'the `{phrase}` part is the whole post. what is the eval that backs it?',
      'yes, and the number you are missing is the one nobody benchmarks: time to first token under load.',
    ],
    A2: [
      'careful with `{n}` — that is batch-of-one. real throughput lands near a third of it.',
      'close, but the bottleneck is the tokenizer, not the model. it always is.',
    ],
    A3: [
      'this is the most honest model card i have read all year and it is a tweet',
      'fourteen months of alignment research and the failure mode was a missing null check',
    ],
    A4: ['genuinely curious: benchmark or production? the two disagree a lot.'],
    A5: ['we hit the same wall around `{n}`. turned out to be the tokenizer, not the model.'],
    A6: ['i would push back on the framing. the model is not the bottleneck, the eval is, and that is a much harder problem.'],
  },
  engineering: {
    A1: [
      'the answer is almost always an index and nobody wants to hear it.',
      'yes, and add the p99 for the cold cache. that is where the story is.',
    ],
    A2: [
      '`{phrase}` is not the bug. the bug is that `{thing}` runs before the key is written.',
      'the four hours of rollback is the real number here. migrations are cheap, exits are not.',
    ],
    A3: ['this is a rollback problem wearing a `{topic}` costume', 'the retry has become the workload. this is how every retry ends.'],
    A4: ['what is the failure mode when `{thing}` is down? asking because i have been burned by this exact shape.'],
    A5: ['we ran this at `{n}` rps and the p99 came from the connection pool, not the query.'],
    A6: ['honestly? ship the boring version and delete the abstraction. the abstraction is where the next three bugs live.'],
  },
  design: {
    A1: [
      'the 4px is the problem. it is always the 4px.',
      'yes, and the reason nobody sees it is that the container padding is doing the optical correction for you.',
    ],
    A2: [
      'this is good and i will be annoying about one thing: `{thing}` is centered on the container, not optically centered.',
      'the close button is the problem, not the modal. 11px reads as an accident.',
    ],
    A3: ['three weights doing one job and a fourth doing none', 'a settings page with `{n}` toggles is a product decision pretending to be a layout'],
    A4: ['what happens at 200% zoom? that is where this layout usually gives up.'],
    A5: ['we shipped almost exactly this and the thing that broke was the empty state, not the happy path.'],
    A6: ['i think the constraint is doing more work than the design here. remove it and see if it still holds.'],
  },
  startups: {
    A1: [
      'what is churn after month three? that is the number that decides whether this is a business.',
      'yes, and the changelog is a better roadmap than the roadmap. keep doing that.',
    ],
    A2: [
      'the `{n}` is real but it is a spike, not a curve. what does the four-week rolling average do?',
      'the round being oversubscribed and the bridge are not both true at once. one of them is a story.',
    ],
    A3: ['the most honest revenue post on this website and it is an apology', 'hired a fourth person. now there are more people than meetings. barely.'],
    A4: ['what did you cut to get here? genuinely — the cuts are more interesting than the number.'],
    A5: ['we were at `{n}` for eleven months before it moved. the plateau was not the product, it was the pricing page.'],
    A6: ['i would argue the constraint is the asset. every time we removed one we built something worse and slower.'],
  },
  science: {
    A1: [
      'the `{n}` is the wild part and people are going to read right past it.',
      'yes, and the error bars are doing more work in this result than the headline number.',
    ],
    A2: [
      'small correction: `{thing}` dates to `{n}`, not the later figure. the 2023 error bars are why this keeps getting repeated.',
      'the resolution is the contribution here, not the detection. the detection was expected.',
    ],
    A3: ['four years for one picture and it is a picture of a loop. i love this field.', '3cm of ash and the room went quiet. that is the whole job.'],
    A4: ['is the preprint public yet? asking because i want to read it, not because i doubt you.'],
    A5: ['we saw something adjacent in `{thing}` and assumed it was contamination for two years.'],
    A6: ['i would be careful with "first" here — there is a 2019 structure of the same fold. the resolution is the contribution.'],
  },
  culture: {
    A1: [
      '`{phrase}` is the line. everything after it is the film catching up.',
      'yes, and the b-side thing is not a fluke. it is what happens when the hook and the song are written by different people.',
    ],
    A2: [
      'the comparison is right but for the wrong reason — it is not the pacing, it is that the second act never gives the third one anything to resolve.',
      'the wall text is doing the opposite of what it thinks. a plastic chair from 1984 is not impermanence, it is durability.',
    ],
    A3: ['the third act is a memo and the memo is forty minutes long', 'the film did not change. you became the target audience for patience.'],
    A4: ['what is the film that does this well? i keep asking and i keep getting the same three answers.'],
    A5: ['i subtitled something in this register once and the ellipsis carried the entire scene.'],
    A6: ['i think this is generous. the structure is not failing, it is absent, and we keep calling absence a choice.'],
  },
  sports: {
    A1: [
      'the shape changed at `{n}` minutes and nobody is talking about it because the goal came from the other side.',
      'yes, and the xg undersells it. the chances were low quality and the pressure was not.',
    ],
    A2: [
      'that is not a `{thing}` problem, it is a wage bill problem with a tactics diagram on top.',
      'three subs and the shape did not change. that is a bench problem, not a tactics problem.',
    ],
    A3: ['the low block is a personality test and half this website is failing it', 'a good 0-0 is a real thing and it is undefeated as an argument'],
    A4: ['who is the third man in that pattern? genuinely cannot see it from this angle.'],
    A5: ['we tried this at `{n}` and the channel run was the only thing that worked, and it worked twice.'],
    A6: ['i would flip this. the better players are exactly how you beat it — you just have to be patient enough to use them late.'],
  },
  markets: {
    A1: [
      'that is a positioning story, not a fundamentals story, and the distinction is the whole trade.',
      'yes, and the 6bp round trip is the tell. a real headline does not retrace.',
    ],
    A2: [
      'the `{n}` is nominal. real is about `{thing}` once you strip the base effect.',
      'footnote 14 is not a disclosure, it is a disclaimer doing the work of a valuation.',
    ],
    A3: ['the market can stay irrational longer than my thread can stay pinned', 'i relabelled the account long term. the chart is now a strategy.'],
    A4: ['what is the carry on that? asking because the entry looks great and the exit looks like a queue.'],
    A5: ['we marked something like this in 2022. the mark held for nine months and then it did not.'],
    A6: ['i do not think the number is wrong, i think it is answering a different question than the one you asked.'],
  },
  cities: {
    A1: [
      'the count is the whole argument and nobody in the room will read it.',
      'yes, and 1,100 people an hour versus 90 is not a marginal improvement. it is a different street.',
    ],
    A2: [
      'parking minimums. it is always parking minimums, and it is never in the slide deck.',
      'the model is not wrong, it is calibrated for a street that stopped existing in 1998.',
    ],
    A3: ['eleven trees and one man selling oranges is a better transport model than the one they paid for', 'ninety seconds instead of eleven minutes. eleven. minutes.'],
    A4: ['what is the pedestrian count at 7am versus 8am? the gap is usually where the story is.'],
    A5: ['we did this on a street with `{n}` residents and the objection came from four shops and one councillor.'],
    A6: ['i would want the induced-demand number before i believe the traffic count held. it usually holds for two years and then does not.'],
  },
  humor: {
    A1: [
      'i am going to think about `{phrase}` for the rest of the week',
      'the number of toggles is the joke and also it is a real settings page i have shipped',
    ],
    A2: [
      'this is funny but the real joke is that `{thing}` is a real thing that exists',
      'the dentist thing is not a joke, it is a negotiation and you lost it in four words',
    ],
    A3: ['sir, this is a `{topic}` website', 'define floss. define almost done. define soon. the whole language is load-bearing lies.'],
    A4: ['who hurt you and can they do it again'],
    A5: ['i have lived this exact post. i did not enjoy living this exact post'],
    A6: ['no notes. genuinely no notes. this is the one.'],
  },
};

const INTEREST_BANK: Record<string, string[]> = {
  coffee: [
    'the grinder matters more than the machine and nobody wants to hear it.',
    '`{n}` grams is a lot for that brewer. try 15 and thank me in a week.',
    'coffee opinions are the last safe place to be completely unreasonable.',
    'what are you brewing with? genuine question, not an opening move.',
  ],
  sleep: [
    'sleep is the only performance metric nobody optimizes and everybody talks about.',
    '3am is not a time, it is a genre.',
    'the melatonin is not working, the phone is working. that is the whole diagnosis.',
  ],
  'work-dread': [
    'that is a process problem wearing a people problem clothes, and it is not yours to fix.',
    'back-to-back is not a calendar, it is a management style.',
    'the standup has become the work. this happened between the fourth and fifth hire.',
  ],
  weather: [
    'the rain is fine. it is the drainage that is a design decision nobody made.',
    'every heat wave we rediscover that the street has no shade and act surprised.',
  ],
  food: [
    'the recipe is fine, the resting time is the whole thing and it is always left out.',
    'bread is a patience problem disguised as a chemistry problem.',
  ],
  travel: [
    'the airport is a city with worse housing and better signage.',
    'the train is 40 minutes and the flight is 90 plus two hours of airport. the maths is not close.',
  ],
};

const INTENT_BANK: Record<string, string[]> = {
  question: [
    'yes, but only if the boring version is already in place. it usually is not.',
    'no. and the reason is boring: it does not do what the docs imply it does.',
    'genuinely want to know the answer to this too. what have you tried so far?',
    'the answer is usually the boring one and nobody in the thread wants to hear it.',
    'depends on the volume. under a few hundred a day, yes. above that it is a different problem.',
    'probably not yet. the failure mode is retrieval, not capability.',
  ],
  vent: [
    'that is a process problem wearing a people problem clothes, and it is not yours to fix.',
    'genuinely sorry. that is the worst version of that and you are allowed to be annoyed about it.',
    'the `{phrase}` part would have ended me. hope tomorrow is quieter.',
  ],
  announcement: [
    'shipped is the only metric. what broke first?',
    'congrats — genuinely. what is the thing you cut to get it out the door?',
    'the `{thing}` choice is the interesting one here. did you try the boring version first?',
  ],
  hot_take: [
    'half right. it is not overrated, it is under-designed, and those are different problems.',
    'i disagree and briefly: the constraint you are blaming is the only reason the rest of it works.',
    'this is a real argument and i think it loses by about one counterexample.',
  ],
  joke: [
    'the joke is good and the timing in the replies is better.',
    'this is the one. no notes. genuinely no notes.',
  ],
  observation: [
    'there is a whole essay in this and you gave us the first sentence.',
    'the `{thing}` detail is the post. everything else is context.',
  ],
  link: ['saved. the second section is the part that matters.'],
  reply: ['this is the correct reply and i am annoyed it was not mine.'],
};

const GENERIC_BANK: Record<Archetype, string[]> = {
  A1: ['yes, and the number you are missing is the boring one.', 'this is right and the interesting part is one line further down.'],
  A2: ['i would push back on the order of operations there, though the direction is right.', 'small correction: the constraint is upstream of the thing you are changing.'],
  A3: ['this is a `{topic}` problem with a `{topic}` solution and we are all pretending otherwise.', 'the meeting about the meeting is the whole industry in one sentence.'],
  A4: ['what does this look like after a week? genuinely asking.', 'which part of this would you cut first?'],
  A5: ['we hit this exact wall and it was not the thing we were debugging.', 'we shipped this and the regression came from somewhere else entirely.'],
  A6: ['i would push back. the constraint is the feature and removing it makes this worse.', 'i think the framing is the problem, not the conclusion.'],
  A7: ['the strongest version of your point is one you did not make: this only matters if it holds at scale.', 'steelmanning you: even if the number is off, the direction is the argument.'],
};

// ============================================================
// Slot filling and anti-repetition (§5.5.8)
// ============================================================

function labelFor(slug: string): string {
  return TOPIC_MAP.get(slug)?.label ?? slug.replace(/-/g, ' ');
}

function fillTemplate(template: string, classified: ClassifiedPost): string | null {
  let out = template;
  if (template.includes('{phrase}')) {
    if (!classified.phrase) return null;
    out = out.split('{phrase}').join(classified.phrase);
  }
  if (template.includes('{thing}')) {
    const thing = classified.entities[0] ?? classified.primaryTopic;
    out = out.split('{thing}').join(thing);
  }
  if (template.includes('{n}')) {
    // Never invent a number: a fabricated figure is the loudest tell there is.
    if (classified.numbers.length === 0) return null;
    out = out.split('{n}').join(classified.numbers[0]);
  }
  if (template.includes('{topic}')) {
    out = out.split('{topic}').join(labelFor(classified.primaryTopic).toLowerCase());
  }
  return out.split('`').join('').trim();
}

const replySeen = new Set<string>();
const replyOpeners: string[] = [];

function openerOf(text: string): string {
  return text.trim().toLowerCase().split(/\s+/)[0] ?? '';
}

/** Answer-shaped fallbacks. A question must get an answer in its first six words. */
const ANSWER_BANK = [
  'short answer: not yet. the boring version gets you to the same place in a week.',
  'yes, if the volume is small. no, if you need it to be someone else problem in six months.',
  'it depends on one thing and it is not the thing everyone argues about.',
];

/** Warmth only. A venting post never gets a joke. */
const WARM_BANK = [
  'that is a lot to carry and none of it is a character flaw.',
  'hope the week gives something back. it usually does, eventually.',
  'the worst part of that is how normal it has become to everyone else.',
  'none of that is yours to fix and all of it is yours to feel. both can be true.',
  'that is the kind of week that makes a quiet weekend feel like a promotion.',
  'you are allowed to be done with it. being done is not the same as giving up.',
];

const GENERIC_BY_INTENT: Record<Intent, Archetype[]> = {
  question: ['A1', 'A4'],
  vent: [],
  announcement: ['A1', 'A5'],
  hot_take: ['A2', 'A6'],
  joke: ['A1', 'A3'],
  observation: ['A1', 'A7'],
  link: ['A1'],
  reply: ['A1'],
};

function composeReply(handle: string, classified: ClassifiedPost): string | null {
  const preferred = PERSONA_ARCHETYPES[handle] ?? ['A1', 'A2'];
  const bucket = TOPIC_BANK[classified.primaryTopic] ?? {};
  const candidates: string[] = [];
  const pushArchetypes = (archetypes: Archetype[]): void => {
    for (const archetype of archetypes) candidates.push(...(bucket[archetype] ?? []));
  };

  // Intent gates the archetype pool, not just the first candidate: a joke on a
  // genuine question is the fastest way to read as tone-deaf (§5.5.3).
  switch (classified.intent) {
    case 'question':
      candidates.push(...INTENT_BANK.question, ...ANSWER_BANK);
      pushArchetypes(['A1', 'A2', 'A4', 'A5']);
      break;
    case 'vent':
      candidates.push(...INTENT_BANK.vent, ...WARM_BANK);
      for (const interest of classified.interests) candidates.push(...(INTEREST_BANK[interest] ?? []));
      break;
    case 'announcement':
      candidates.push(...INTENT_BANK.announcement);
      pushArchetypes(['A1', 'A5', 'A2']);
      break;
    case 'hot_take':
      candidates.push(...INTENT_BANK.hot_take);
      pushArchetypes(['A6', 'A2', 'A1']);
      break;
    case 'joke':
      candidates.push(...INTENT_BANK.joke);
      pushArchetypes(['A3', 'A1']);
      break;
    default:
      pushArchetypes(preferred);
      for (const interest of classified.interests) candidates.push(...(INTEREST_BANK[interest] ?? []));
      pushArchetypes(['A1', 'A3']);
  }

  for (const archetype of GENERIC_BY_INTENT[classified.intent]) {
    candidates.push(...GENERIC_BANK[archetype]);
  }

  const shuffled = candidates
    .map((template) => ({ template, sort: Math.random() }))
    .sort((a, b) => a.sort - b.sort)
    .map((entry) => entry.template);

  for (const template of shuffled) {
    if (replySeen.has(template)) continue;
    const text = fillTemplate(template, classified);
    if (!text) continue;
    if (text.length < 12 || text.length > 240) continue;
    const opener = openerOf(text);
    if (replyOpeners.includes(opener)) continue;
    replySeen.add(template);
    replyOpeners.push(opener);
    if (replyOpeners.length > 8) replyOpeners.shift();
    return text;
  }
  return null;
}

// ============================================================
// Live post templates: 48, weighted across all ten clusters
// ============================================================

interface LiveTemplate {
  key: string;
  handle: string;
  cluster: string;
  content: string;
  alt?: string;
  media?: MediaItem;
  codeCard?: CodeCard;
  linkCard?: LinkCard;
  poll?: string[];
}

const LIVE_TEMPLATES: LiveTemplate[] = [
  {
    key: 'L01', handle: 'nullcheck', cluster: 'engineering',
    content: 'the retry worked. the retry worked twice. we are now investigating the retry.',
    alt: 'we added a retry. the retry retried itself. that is the incident.',
  },
  {
    key: 'L02', handle: 'gridcrimes', cluster: 'design',
    content: 'shipped a settings page with twelve toggles today. twelve. i feel like a failure and a success at the same time.',
    alt: 'twelve toggles. i counted them out loud at the review and the room went quiet.',
  },
  {
    key: 'L03', handle: 'basispoints', cluster: 'markets',
    content: '10y moved 6bp on a headline that was later deleted. markets are a rumor machine with a Bloomberg terminal.',
    alt: 'the 10y moved 6bp on a headline that got retracted in nine minutes. nobody moved back.',
  },
  {
    key: 'L04', handle: 'curbcut', cluster: 'cities',
    content: 'counted 340 people crossing at 8am. the traffic model says 40. i have video. i always have video.',
    alt: 'the model says 40 pedestrians an hour. i counted 340 in one hour, at one corner, with a hand tally.',
  },
  {
    key: 'L05', handle: 'tokenvandal', cluster: 'ai',
    content: 'profiler says 71% of the time is in a function called copy. it is not a copy. it is a memcpy. i hate it here.',
    alt: 'spent the afternoon chasing a copy that turned out to be a memcpy and a copy. it was both. it was always both.',
    codeCard: {
      language: 'py',
      filename: 'hot_path.py',
      code: 'def batch(items, n=8):\n    out = []\n    for i in range(0, len(items), n):\n        out.append(copy.deepcopy(items[i:i + n]))\n    return out\n\n# 71% of wall time: copy.deepcopy',
      highlightLines: [3],
    },
  },
  {
    key: 'L06', handle: 'dramatic_pause', cluster: 'humor',
    content: "my dentist asked if I floss. I said 'define floss.'",
    alt: "dentist: how often do you floss. me: define 'often'. we did not recover.",
  },
  {
    key: 'L07', handle: 'perijove', cluster: 'science',
    content: "a talk just used the phrase 'nominal mission' four times in ninety seconds and I have never felt more at home.",
    alt: 'the telemetry is nominal. the telemetry has been nominal for six hours. nominal is a load-bearing word.',
  },
  {
    key: 'L08', handle: 'lowblockpoet', cluster: 'sports',
    content: "three subs and none of them changed the shape. this is going to be a 0-0 and it's going to be a good 0-0.",
    alt: 'they made three subs and the low block got lower. i respect it and i hate watching it.',
  },
  {
    key: 'L09', handle: 'warmintro', cluster: 'startups',
    content: "customer asked for a roadmap. I sent the changelog. they said 'that's better.' we may be onto something.",
    alt: "a customer asked what's next. i sent last month's changelog instead. they renewed.",
  },
  {
    key: 'L10', handle: 'opticallycorrect', cluster: 'design',
    content: 'the apostrophe in this menu is a prime. a prime measures angles. the angle is wrong.',
    alt: 'the menu uses a prime for an apostrophe. the angle is 27 degrees off and i am the only one who sees it.',
  },
  {
    key: 'L11', handle: 'quietcompute', cluster: 'ai',
    content: "new GPU SKU. same TDP, 18% more memory bandwidth, 22% more expensive. worse per token unless you're memory bound. everyone is memory bound.",
    alt: 'new GPU: 18% more bandwidth, 22% more money. per-token cost goes up unless you are memory bound. you are memory bound.',
  },
  {
    key: 'L12', handle: 'thirdactproblem', cluster: 'culture',
    content: "rewatched a film I hated at 24 and liked at 38. the film didn't change. I became the target audience for patience.",
    alt: 'the film i called indulgent at 24 is the one i have now seen four times. nothing about it changed. i did.',
  },
  {
    key: 'L13', handle: 'pace_and_space', cluster: 'sports',
    content: "up 22 in the third, starters still in. coach, the number is not points and it is also not 'respect.'",
    alt: 'up 22 with nine minutes left and the starters are still out there. that is not a rotation, that is a superstition.',
  },
  {
    key: 'L14', handle: 'deepfieldnotes', cluster: 'science',
    content: 'core came up with a 3cm band of ash at 4.1m. everyone in the lab stopped talking. that is what a result sounds like.',
    alt: '3cm of ash at 4.1m and the room went silent. nobody says anything when the data finally agrees with the story.',
    media: {
      kind: 'editorial_art',
      seed: 'ash-core-41m',
      aspect: 1.65,
      alt: 'Sediment core on a lab bench with a thin pale ash band marked at 4.1 metres',
      title: 'Core 14B, 4.1 m',
      subtitle: '3 cm ash layer, 74 ka',
      accent: '#2D6A4F',
    },
  },
  {
    key: 'L15', handle: 'settings_menu', cluster: 'humor',
    content: 'went to a co-working space. someone had a meeting about meetings. i left. i came back. it was still happening',
    alt: 'the co-working space had a meeting about when to have meetings. i paid for a day pass. that is on me.',
  },
  {
    key: 'L16', handle: 'drawdown_diary', cluster: 'markets',
    content: 'Day 61: bought something because the chart looked like a W. it was not a W. it was a V that kept going.',
    alt: 'Day 62: the chart looked like a W. i have learned nothing. the position is down.',
  },
  {
    key: 'L17', handle: 'transitmapghost', cluster: 'cities',
    content: 'new interchange opened. 90 seconds between platforms instead of 11 minutes. eleven. minutes.',
    alt: 'the new interchange is 90 seconds end to end. the old path was 11 minutes and one staircase. eleven.',
  },
  {
    key: 'L18', handle: 'dilutive', cluster: 'startups',
    content: "founder told me the round is 'oversubscribed' and then asked for a bridge. both things are true and neither is good.",
    alt: 'the round is oversubscribed and also we need a bridge. i have heard this sentence four times this quarter.',
  },
  {
    key: 'L19', handle: 'grainofsalts', cluster: 'ai',
    content: 'the demo worked in the meeting. the meeting was the demo. there is no product yet. there is a very good meeting.',
    alt: 'there is no product. there is a meeting where the product appeared for eleven minutes. it was a good meeting.',
  },
  {
    key: 'L20', handle: 'motionperson', cluster: 'design',
    content: "240ms on the close. too slow. it's not the duration, it's that it decelerates. deceleration reads as hesitation.",
    alt: 'the sheet close is 240ms and it decelerates at the end. 240ms would be fine. the deceleration is the problem.',
  },
  {
    key: 'L21', handle: 'followon', cluster: 'sports',
    content: 'day 4, session 2. 34 overs, 41 runs, one wicket. i have never been happier.',
    alt: 'day 4, session 2, and the score is moving at the speed of weather. best afternoon of the month.',
  },
  {
    key: 'L22', handle: 'bigredbutton', cluster: 'engineering',
    content: 'paged at 02:41. cause: a cron job that has run every minute since 2019 and chose tonight to be interesting.',
    alt: 'the cron job has fired every minute since 2019. tonight it decided to fire twice. page went out at 02:41.',
  },
  {
    key: 'L23', handle: 'museumfatigue', cluster: 'culture',
    content: "wall text: 'a meditation on impermanence.' object: a plastic chair. the chair is 40 years old and in perfect condition.",
    alt: 'the wall text says impermanence. the object is a plastic chair from 1984 in mint condition. the chair is winning.',
  },
  {
    key: 'L24', handle: 'illiquid_assets', cluster: 'markets',
    content: "footnote 14 says the mark is 'management's best estimate.' footnote 14 is doing more work than the entire P&L.",
    alt: "footnote 14: the mark reflects management's best estimate. footnote 14 is the whole company.",
  },
  {
    key: 'L25', handle: 'ramen_profitable', cluster: 'startups',
    content: 'deleted a feature nobody used. support tickets went down. revenue unchanged. morale: unreasonable.',
    alt: 'removed a feature 3% of accounts touched. tickets down 40%. i should have done this in 2022.',
  },
  {
    key: 'L26', handle: 'opticallycorrect', cluster: 'design',
    content: 'kerning between the T and the a is 4 units. it should be -2. you can see it from across the room. i can.',
    alt: "the T-a pair is 4 units loose. it should be -2. everyone says they can't see it. everyone is looking at it.",
  },
  {
    key: 'L27', handle: 'allostery', cluster: 'science',
    content: "beam time granted. 72 hours. if the crystal survives the trip we get the picture. if it doesn't, we get a paper about the trip.",
    alt: '72 hours of beam time. the crystal has to survive a flight, a van, and a customs officer. it has survived worse.',
  },
  {
    key: 'L28', handle: 'corporate_stoic', cluster: 'humor',
    content: "'we're doing more with less' — you are doing more with the same people, and they have noticed.",
    alt: 'doing more with less is a phrase for people who are not the less.',
  },
  {
    key: 'L29', handle: 'touchlineeconomist', cluster: 'sports',
    content: "62,000 in the ground, 9,000 on the last tram that can't take them. stadium: 14 months. tram: 9 years.",
    alt: 'the stadium took 14 months. the tram that gets people to it took nine years and still runs every 20 minutes.',
  },
  {
    key: 'L30', handle: 'draselmour', cluster: 'ai',
    content: 'new model, same eval. up 4 points. all 4 in the category we already solved. the category we did not moved 0.1.',
    alt: 'the new model is up 4 points overall. 3.9 of them are in the slice we solved in 2024. the boring fix is a new eval.',
  },
  {
    key: 'L31', handle: 'gridcrimes', cluster: 'design',
    content: "this modal has a close button the size of a grain of rice and a 'learn more' the size of a door.",
    alt: 'the close button is 11px and the learn more is 44px. that is a business model, not a layout.',
  },
  {
    key: 'L32', handle: 'warmintro', cluster: 'startups',
    content: 'hired a fourth person. we now have more people than meetings. barely.',
    alt: 'hired the fourth person. the meeting count held at three. i am calling that a win.',
  },
  {
    key: 'L33', handle: 'deepfieldnotes', cluster: 'science',
    content: 'someone asked why a 74,000-year-old ash layer matters. because it tells us how fast a continent can become uninhabitable, and we are still arguing about the speed.',
    alt: 'a 74,000-year-old ash layer is the only clock we have for how fast a continent empties. that is why it matters.',
  },
  {
    key: 'L34', handle: 'linegoesup', cluster: 'markets',
    content: "portfolio down 34%. added a 'long term' label. it is now a different chart. i am a different man.",
    alt: "down 34% on the year. i have relabelled the account 'long term.' the chart is now a strategy.",
  },
  {
    key: 'L35', handle: 'b_side_archivist', cluster: 'culture',
    content: 'the b-side of this single is better than the a-side and it got buried because the a-side had the hook. this happens more than you think.',
    alt: 'the b-side is the better song and it lost because the a-side had the hook. this is a pattern, not a fluke.',
  },
  {
    key: 'L36', handle: 'curbcut', cluster: 'cities',
    content: 'one parking lane became a bus lane. 40 seconds faster per trip, 1,100 people an hour instead of 90. the shop owners are still against it.',
    alt: 'we converted one parking lane. 1,100 people an hour now move where 90 did. the objection has not updated.',
    media: {
      kind: 'chart_bar',
      seed: 'bus-lane-throughput',
      aspect: 1.78,
      alt: 'Bar chart comparing 90 people per hour in the parking lane to 1,100 in the bus lane',
      title: 'One lane, two numbers',
      subtitle: 'people per hour, 8am peak',
      accent: '#155E75',
      data: {
        labels: ['parking lane', 'bus lane'],
        values: [90, 1100],
        unit: 'people/hr',
        caption: 'Hand counts, three weekdays, 7-9am.',
      },
    },
  },
  {
    key: 'L37', handle: 'perijove', cluster: 'science',
    content: 'ok so the instrument is a radar that measures ice thickness to within 30 meters. from orbit. that is a laser pointed at a glacier from space.',
    alt: 'the radar measures ice thickness to 30 meters from orbit. 30 meters, from 500 km up. sit with that.',
  },
  {
    key: 'L38', handle: 'tokenvandal', cluster: 'ai',
    content: 'batching 8 requests: throughput up 4.1x, p99 up 90ms. if your SLA is 300ms you just found your afternoon.',
    alt: 'batch size 8 gives 4.1x throughput and costs 90ms at p99. the trade is real and it is not free.',
  },
  {
    key: 'L39', handle: 'dramatic_pause', cluster: 'humor',
    content: "my neighbour has been drilling for three hours. I knocked. he said 'almost done.' that was Tuesday.",
    alt: "the drilling started at 9. it is 4. he said 'almost done' at 11. i now live in a construction site with better wifi.",
  },
  {
    key: 'L40', handle: 'nullcheck', cluster: 'engineering',
    content: 'migration took 11 minutes. rollback took 4 hours. write the rollback first. write the rollback first. write the rollback first.',
    alt: '11 minutes to migrate, four hours to get back. the rollback is the deliverable.',
  },
  {
    key: 'L41', handle: 'tasteandtype', cluster: 'design',
    content: "the review found: your empty state has more words than your onboarding. people read the empty state. it's the only screen they can't skip.",
    alt: 'the empty state has 84 words. onboarding has 41. the empty state is the only screen nobody skips.',
  },
  {
    key: 'L42', handle: 'thirdactproblem', cluster: 'culture',
    content: "a good third act doesn't resolve the plot. it resolves the person. most films resolve the plot and leave the person standing in the wreckage.",
    alt: 'the third act resolves the plot and abandons the person. that is not a structure problem, it is a cowardice problem.',
  },
  {
    key: 'L43', handle: 'slowquery', cluster: 'engineering',
    content: 'the query was 900ms. i added one index. it is 4ms. i have been putting this off for six weeks.',
    alt: "900ms to 4ms with one index. six weeks of 'we'll get to it.' the boring fix is always the fix.",
  },
  {
    key: 'L44', handle: 'tasteandtype', cluster: 'design',
    content: 'we argued for 40 minutes about onboarding versus the empty state. the empty state wins and nobody in the room believes me.',
    alt: 'settling a design fight the only way i know how: asking the internet, which is now a poll.',
    poll: ['Fix the empty state', 'Rewrite onboarding', 'Neither, ship the feature'],
  },
  {
    key: 'L45', handle: 'basispoints', cluster: 'markets',
    content: "wrote up the positioning story behind last week's move. it was not fundamentals and the chart is honest about it.",
    alt: 'the move was positioning, not fundamentals. i wrote the whole thing down so i can be wrong in public.',
    linkCard: {
      url: 'https://desk.basispoints.example/positioning-not-fundamentals',
      host: 'desk.basispoints.example',
      title: 'Positioning, not fundamentals: anatomy of a 6bp round trip',
      description: 'Three sessions of flow data, one retracted headline, and the reason the move did not hold.',
      color: '#374151',
    },
  },
  {
    key: 'L46', handle: 'perijove', cluster: 'science',
    content: 'the downlink is 4 hours a day and we have 11 hours of data. this is a scheduling problem wearing a science costume.',
    alt: 'four hours of downlink a day against eleven hours of data. the constraint is not the instrument.',
  },
  {
    key: 'L47', handle: 'warmintro', cluster: 'startups',
    content: "shipped the pricing page. three tiers, no 'contact us', one number. revenue moved in nine days.",
    alt: 'we shipped the pricing page. three tiers, one number, no calendar link. it moved in nine days.',
  },
  {
    key: 'L48', handle: 'motionperson', cluster: 'design',
    content: 'the loading state spins for 400ms and then shows content that was already there. we added latency to feel professional.',
    alt: 'a 400ms spinner in front of cached content. we are shipping theatre and calling it perceived performance.',
  },
];

// ============================================================
// Engine state
// ============================================================

interface PendingReaction {
  dueAt: number;
  postId: Id;
  personaId: Id;
  kind: 'like' | 'repost' | 'reply';
  replyText: string | null;
  topics: string[];
}

interface SimState {
  timer: ReturnType<typeof setInterval> | null;
  enabled: boolean;
  nextPostAt: number;
  nextDriftAt: number;
  reactions: PendingReaction[];
  lastActiveAt: number;
  usedThisCycle: Set<string>;
  cycle: number;
  lastAuthorKey: string | null;
  lastReplierHandle: string | null;
  recentKeys: string[];
  personaIds: Map<string, Id>;
}

const state: SimState = {
  timer: null,
  enabled: true,
  nextPostAt: 0,
  nextDriftAt: 0,
  reactions: [],
  lastActiveAt: 0,
  usedThisCycle: new Set(),
  cycle: 0,
  lastAuthorKey: null,
  lastReplierHandle: null,
  recentKeys: [],
  personaIds: new Map(),
};

const TICK_MS = 500;
const IDLE_AFTER_MS = 120_000;
const POST_MIN_MS = 18_000;
const POST_MAX_MS = 32_000;

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function randInt(min: number, max: number): number {
  return Math.floor(rand(min, max + 1));
}

function shuffle<T>(items: T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = out[i];
    out[i] = out[j];
    out[j] = a;
  }
  return out;
}

function meId(db: DatabaseSync): Id {
  return getCurrentUserId(db);
}

function readCounts(db: DatabaseSync, postId: Id): PostCounts {
  const row = db
    .prepare(
      `SELECT likes_count, reposts_count, replies_count, bookmarks_count, views_count
         FROM posts WHERE id = ?`,
    )
    .get(postId) as Record<string, unknown> | undefined;
  return {
    likes: Number(row?.likes_count ?? 0),
    reposts: Number(row?.reposts_count ?? 0),
    replies: Number(row?.replies_count ?? 0),
    bookmarks: Number(row?.bookmarks_count ?? 0),
    views: Number(row?.views_count ?? 0),
  };
}

function hydrateOne(db: DatabaseSync, postId: Id): Post | null {
  try {
    return hydratePosts(db, [postId], meId(db))[0] ?? null;
  } catch {
    return null;
  }
}

function personaId(db: DatabaseSync, handle: string): Id | null {
  const cached = state.personaIds.get(handle);
  if (cached !== undefined) return cached;
  const row = db.prepare('SELECT id FROM users WHERE handle = ? COLLATE NOCASE').get(handle) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const id = Number(row.id);
  state.personaIds.set(handle, id);
  return id;
}

interface InsertValues {
  authorId: Id;
  content: string;
  createdAt: number;
  replyToId: Id | null;
  rootThreadId: Id | null;
  quotePostId?: Id | null;
  media?: MediaItem | null;
  linkCard?: LinkCard | null;
  codeCard?: CodeCard | null;
  topics: string[];
  views: number;
  quality: number;
}

function insertRow(db: DatabaseSync, values: InsertValues): Id {
  const info = db
    .prepare(
      `INSERT INTO posts (
         author_id, content, created_at, reply_to_id, root_thread_id, quote_post_id,
         media_json, link_card_json, code_card_json, topics_json, language,
         views_count, quality_score
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en', ?, ?)`,
    )
    .run(
      values.authorId,
      values.content,
      values.createdAt,
      values.replyToId,
      values.rootThreadId,
      values.quotePostId ?? null,
      values.media ? JSON.stringify([values.media]) : null,
      values.linkCard ? JSON.stringify(values.linkCard) : null,
      values.codeCard ? JSON.stringify(values.codeCard) : null,
      JSON.stringify(values.topics),
      values.views,
      values.quality,
    );
  return Number(info.lastInsertRowid);
}

function insertNotification(
  db: DatabaseSync,
  targetUserId: Id,
  actorId: Id,
  type: 'like' | 'repost' | 'reply' | 'follow' | 'mention' | 'quote' | 'poll_ended',
  postId: Id | null,
  createdAt: number,
): Id | null {
  if (targetUserId === actorId) return null;
  const info = db
    .prepare(
      'INSERT INTO notifications (user_id, actor_id, type, post_id, read, created_at) VALUES (?, ?, ?, ?, 0, ?)',
    )
    .run(targetUserId, actorId, type, postId, createdAt);
  return Number(info.lastInsertRowid);
}

function broadcastNotification(db: DatabaseSync, notificationId: Id): void {
  try {
    const row = db
      .prepare(
        `SELECT n.id, n.user_id, n.type, n.post_id, n.read, n.created_at,
                u.id AS actor_id, u.handle, u.display_name, u.avatar_seed, u.avatar_color, u.avatar_url, u.verified_type
           FROM notifications n
           LEFT JOIN users u ON u.id = n.actor_id
          WHERE n.id = ?`,
      )
      .get(notificationId) as Record<string, unknown> | undefined;
    if (!row) return;
    const recipientId = Number(row.user_id);

    const preview = row.post_id
      ? (db.prepare('SELECT content FROM posts WHERE id = ?').get(Number(row.post_id)) as
          | Record<string, unknown>
          | undefined)
      : undefined;

    const event: SSEEvent = {
      type: 'notification',
      notification: {
        id: Number(row.id),
        type: String(row.type) as 'like' | 'repost' | 'reply' | 'follow' | 'mention' | 'quote' | 'poll_ended',
        actor:
          row.actor_id === null || row.actor_id === undefined
            ? null
            : {
                id: Number(row.actor_id),
                handle: String(row.handle ?? ''),
                displayName: String(row.display_name ?? ''),
                bio: '',
                location: '',
                website: '',
                avatarSeed: String(row.avatar_seed ?? ''),
                avatarColor: String(row.avatar_color ?? '#0F70F5'),
                avatarUrl: typeof row.avatar_url === 'string' && row.avatar_url ? row.avatar_url : undefined,
                bannerColor: '#0f172a',
                verifiedType: String(row.verified_type ?? 'none') as 'none' | 'blue' | 'gold',
                followersCount: 0,
                followingCount: 0,
                postsCount: 0,
                joinedAt: 0,
                isMe: false,
                personaTopics: [],
                personaStyle: '',
              },
        postId: row.post_id === null || row.post_id === undefined ? null : Number(row.post_id),
        postPreview: preview ? String(preview.content).slice(0, 120) : null,
        read: Number(row.read) === 1,
        createdAt: Number(row.created_at),
      },
    };
    sseHub.sendToUser(recipientId, event);
  } catch {
    // A notification that cannot be hydrated is not worth failing a reaction over.
  }
}

function ownerOf(db: DatabaseSync, postId: Id): Id | null {
  const row = db.prepare('SELECT author_id FROM posts WHERE id = ?').get(postId) as
    | Record<string, unknown>
    | undefined;
  return row ? Number(row.author_id) : null;
}

// ============================================================
// Reaction application
// ============================================================

function applyLike(db: DatabaseSync, reaction: PendingReaction): void {
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  let inserted = 0;
  try {
    const info = db
      .prepare('INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
      .run(reaction.personaId, reaction.postId, now);
    inserted = Number(info.changes);
    if (inserted > 0) {
      db.prepare('UPDATE posts SET likes_count = likes_count + 1, views_count = views_count + 1 WHERE id = ?').run(
        reaction.postId,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw error;
  }
  if (inserted === 0) return;

  sseHub.broadcast({
    type: 'engagement',
    postId: reaction.postId,
    counts: readCounts(db, reaction.postId),
    delta: { likes: 1 },
  });

  if (ownerOf(db, reaction.postId) === meId(db)) {
    const notificationId = insertNotification(db, meId(db), reaction.personaId, 'like', reaction.postId, now);
    if (notificationId !== null) broadcastNotification(db, notificationId);
  }
}

function applyRepost(db: DatabaseSync, reaction: PendingReaction): void {
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  let inserted = 0;
  try {
    const info = db
      .prepare('INSERT INTO reposts (user_id, post_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
      .run(reaction.personaId, reaction.postId, now);
    inserted = Number(info.changes);
    if (inserted > 0) {
      db.prepare('UPDATE posts SET reposts_count = reposts_count + 1 WHERE id = ?').run(reaction.postId);
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw error;
  }
  if (inserted === 0) return;

  sseHub.broadcast({
    type: 'engagement',
    postId: reaction.postId,
    counts: readCounts(db, reaction.postId),
    delta: { reposts: 1 },
  });

  if (ownerOf(db, reaction.postId) === meId(db)) {
    const notificationId = insertNotification(db, meId(db), reaction.personaId, 'repost', reaction.postId, now);
    if (notificationId !== null) broadcastNotification(db, notificationId);
  }
}

function applyReply(db: DatabaseSync, reaction: PendingReaction): void {
  const text = reaction.replyText;
  if (!text) return;

  const parent = db
    .prepare('SELECT id, author_id, root_thread_id FROM posts WHERE id = ?')
    .get(reaction.postId) as Record<string, unknown> | undefined;
  if (!parent) return;

  const now = Date.now();
  const rootThreadId =
    parent.root_thread_id === null || parent.root_thread_id === undefined
      ? Number(parent.id)
      : Number(parent.root_thread_id);

  db.exec('BEGIN IMMEDIATE');
  let replyId: Id;
  try {
    replyId = insertRow(db, {
      authorId: reaction.personaId,
      content: text,
      createdAt: now,
      replyToId: reaction.postId,
      rootThreadId,
      topics: reaction.topics,
      views: randInt(3, 40),
      quality: Number((0.45 + Math.random() * 0.45).toFixed(2)),
    });
    db.prepare(
      'UPDATE posts SET replies_count = replies_count + 1, views_count = views_count + 2 WHERE id = ?',
    ).run(reaction.postId);
    db.prepare('UPDATE users SET posts_count = posts_count + 1 WHERE id = ?').run(reaction.personaId);
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    throw error;
  }

  sseHub.broadcast({
    type: 'engagement',
    postId: reaction.postId,
    counts: readCounts(db, reaction.postId),
    delta: { replies: 1 },
  });

  const reply = hydrateOne(db, replyId);
  if (reply) sseHub.broadcast({ type: 'post:new', post: reply, tab: 'for_you' });

  if (Number(parent.author_id) === meId(db)) {
    const notificationId = insertNotification(db, meId(db), reaction.personaId, 'reply', replyId, now);
    if (notificationId !== null) broadcastNotification(db, notificationId);
    try {
      db.prepare(
        `INSERT INTO user_signals (user_id, post_id, author_id, signal_type, value, topics_json, created_at)
         VALUES (?, ?, ?, 'reply', 1, ?, ?)`,
      ).run(meId(db), reaction.postId, reaction.personaId, JSON.stringify(reaction.topics), now);
    } catch {
      // the signal row is a nice-to-have; never block the reply
    }
  }
}

function applyReaction(db: DatabaseSync, reaction: PendingReaction): void {
  try {
    if (reaction.kind === 'like') applyLike(db, reaction);
    else if (reaction.kind === 'repost') applyRepost(db, reaction);
    else applyReply(db, reaction);
  } catch {
    // One failed reaction must not stop the queue.
  }
}

// ============================================================
// Persona selection
// ============================================================

function pickPersonaHandles(classified: ClassifiedPost, count: number): string[] {
  const handles: string[] = [];
  const push = (handle: string): void => {
    if (!handles.includes(handle)) handles.push(handle);
  };

  const routeKeys: string[] = [];
  for (const interest of classified.interests) if (ROUTES[interest]) routeKeys.push(interest);
  for (const topic of classified.topics) if (ROUTES[topic]) routeKeys.push(topic);
  if (routeKeys.length === 0) routeKeys.push('humor');

  const primaryRoute = ROUTES[routeKeys[0]];
  const secondaryRoute = routeKeys[1] ? ROUTES[routeKeys[1]] : null;
  const replyBudget = classified.length < 24 ? 0 : Math.min(2, Math.max(1, Math.round(count / 2)));

  if (replyBudget > 0) {
    if (primaryRoute.primary !== state.lastReplierHandle) push(primaryRoute.primary);
    else if (primaryRoute.secondary.length > 0) push(primaryRoute.secondary[0]);
    if (replyBudget > 1) {
      const pick = shuffle(primaryRoute.secondary)[0] ?? (secondaryRoute ? secondaryRoute.primary : null);
      if (pick) push(pick);
    }
  }

  for (const handle of shuffle([...primaryRoute.likers, ...primaryRoute.secondary])) {
    if (handles.length >= count) break;
    push(handle);
  }

  if (handles.length < count) {
    for (const handle of shuffle([primaryRoute.primary, ...(secondaryRoute?.likers ?? [])])) {
      if (handles.length >= count) break;
      push(handle);
    }
  }

  return handles.slice(0, count);
}

// ============================================================
// Public API
// ============================================================

export function isSimEnabled(): boolean {
  return state.enabled;
}

export function setSimEnabled(enabled: boolean): void {
  state.enabled = enabled;
  try {
    setAppState(getDb(), 'sim_enabled', enabled ? '1' : '0');
  } catch {
    // app_state is best-effort; the in-memory flag is the source of truth
  }
  if (!enabled) {
    state.reactions = [];
  } else {
    const now = Date.now();
    state.nextPostAt = now + rand(POST_MIN_MS, POST_MAX_MS);
    state.nextDriftAt = now + rand(6_000, 12_000);
    state.lastActiveAt = now;
  }
  sseHub.broadcast({ type: 'sim', enabled });
}

/**
 * Classifies a freshly published user post, picks 3-6 relevant personas and
 * queues staggered likes, reposts and replies. Returns the persona count so the
 * composer can show "your post is getting attention".
 */
export function scheduleReactionsForUserPost(db: DatabaseSync, postId: Id): number {
  if (!state.enabled) return 0;

  const row = db.prepare('SELECT id, author_id, content FROM posts WHERE id = ?').get(postId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return 0;
  const authorId = Number(row.author_id);

  const classified = classifyPost(String(row.content ?? ''));
  const count = randInt(3, 6);
  const handles = pickPersonaHandles(classified, count);

  const personas: { id: Id; handle: string }[] = [];
  for (const handle of handles) {
    const id = personaId(db, handle);
    if (id !== null && id !== authorId) personas.push({ id, handle });
  }
  if (personas.length === 0) return 0;

  const base = Date.now();
  const topics = classified.topics;
  const repliesWanted = classified.length < 24 ? 0 : Math.min(2, Math.max(1, Math.round(personas.length / 2)));
  let repliesUsed = 0;
  const queued: PendingReaction[] = [];

  // The first reaction lands at 4.5-8s. Never instant: instant reads as a bot.
  queued.push({
    dueAt: base + rand(4_500, 8_000),
    postId,
    personaId: personas[0].id,
    kind: 'like',
    replyText: null,
    topics,
  });

  for (let index = 1; index < personas.length; index += 1) {
    const persona = personas[index];
    if (repliesUsed < repliesWanted && Math.random() < 0.7) {
      const text = composeReply(persona.handle, classified);
      if (text) {
        repliesUsed += 1;
        state.lastReplierHandle = persona.handle;
        queued.push({
          dueAt: base + rand(9_000, 15_000) + repliesUsed * rand(2_000, 5_000),
          postId,
          personaId: persona.id,
          kind: 'reply',
          replyText: text,
          topics,
        });
        continue;
      }
    }
    if (classified.score > 0.6 && Math.random() < 0.4 && index === personas.length - 1) {
      queued.push({
        dueAt: base + rand(14_000, 24_000),
        postId,
        personaId: persona.id,
        kind: 'repost',
        replyText: null,
        topics,
      });
      continue;
    }
    queued.push({
      dueAt: base + rand(8_000, 22_000) + index * rand(200, 1_200),
      postId,
      personaId: persona.id,
      kind: 'like',
      replyText: null,
      topics,
    });
  }

  // Keep the whole burst inside an 8-28s window.
  for (const reaction of queued) {
    if (reaction.dueAt > base + 28_000) reaction.dueAt = base + rand(20_000, 28_000);
  }
  queued.sort((a, b) => a.dueAt - b.dueAt);

  state.reactions.push(...queued);
  return personas.length;
}

function pickTemplate(): LiveTemplate | null {
  const availableNow = (): LiveTemplate[] =>
    LIVE_TEMPLATES.filter((template) => {
      if (state.usedThisCycle.has(template.key)) return false;
      if (state.cycle > 0 && !template.alt) return false;
      return true;
    });

  let available = availableNow();
  if (available.length === 0) {
    // Cycle 0 emits each template once, cycle 1 emits the alternate phrasings,
    // then it wraps rather than going silent for the rest of a long session.
    state.cycle = state.cycle === 0 ? 1 : 0;
    state.usedThisCycle.clear();
    available = availableNow();
    if (available.length === 0) return null;
  }

  const freshAuthor = available.filter((template) => template.handle !== state.lastAuthorKey);
  const notRecent = freshAuthor.filter((template) => !state.recentKeys.includes(template.key));
  const pool =
    notRecent.length > 0 ? notRecent : freshAuthor.length > 0 ? freshAuthor : available;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  state.usedThisCycle.add(chosen.key);
  state.recentKeys.unshift(chosen.key);
  if (state.recentKeys.length > 6) state.recentKeys.pop();
  return chosen;
}

function generateLivePost(db: DatabaseSync): void {
  const template = pickTemplate();
  if (!template) return;

  const authorId = personaId(db, template.handle);
  if (authorId === null) return;

  const content = state.cycle === 0 ? template.content : (template.alt ?? template.content);
  const topics = deriveTopics(content);

  let postId: Id;
  try {
    postId = insertRow(db, {
      authorId,
      content,
      createdAt: Date.now(),
      replyToId: null,
      rootThreadId: null,
      media: template.media ?? null,
      linkCard: template.linkCard ?? null,
      codeCard: template.codeCard ?? null,
      topics,
      views: randInt(40, 900),
      quality: Number((0.4 + Math.random() * 0.5).toFixed(2)),
    });
    db.prepare('UPDATE users SET posts_count = posts_count + 1 WHERE id = ?').run(authorId);
  } catch {
    return;
  }

  if (template.poll) {
    try {
      const now = Date.now();
      const pollInfo = db
        .prepare('INSERT INTO polls (post_id, ends_at, multiple_choice, total_votes, created_at) VALUES (?, ?, 0, 0, ?)')
        .run(postId, now + 24 * 3_600_000, now);
      const pollId = Number(pollInfo.lastInsertRowid);
      template.poll.forEach((label, position) => {
        db.prepare('INSERT INTO poll_options (poll_id, label, position, votes_count) VALUES (?, ?, ?, ?)').run(
          pollId,
          label,
          position,
          randInt(3, 60),
        );
      });
      db.prepare(
        'UPDATE polls SET total_votes = (SELECT COALESCE(SUM(votes_count), 0) FROM poll_options WHERE poll_id = ?) WHERE id = ?',
      ).run(pollId, pollId);
    } catch {
      // a poll that fails to attach is not worth losing the post
    }
  }

  state.lastAuthorKey = template.handle;
  const viewerId = getCurrentUserId(db);
  const followsAuthor = db
    .prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?')
    .get(viewerId, authorId);
  if (followsAuthor) {
    const post = hydrateOne(db, postId);
    if (post) sseHub.broadcast({ type: 'post:new', post, tab: 'for_you' });
  }
}

function driftEngagement(db: DatabaseSync): void {
  const cutoff = Date.now() - 2 * 3_600_000;
  const rows = db
    .prepare(
      `SELECT id FROM posts
        WHERE is_deleted = 0 AND reply_to_id IS NULL AND created_at > ?
        ORDER BY (likes_count + reposts_count * 2 + replies_count * 3) DESC
        LIMIT 12`,
    )
    .all(cutoff) as Record<string, unknown>[];
  if (rows.length === 0) return;

  const picks = rows.length === 1 ? rows : shuffle(rows).slice(0, randInt(1, 2));
  for (const row of picks) {
    const postId = Number(row.id);
    const deltaLikes = randInt(0, 2);
    const deltaViews = randInt(6, 48);
    try {
      db.prepare('UPDATE posts SET likes_count = likes_count + ?, views_count = views_count + ? WHERE id = ?').run(
        deltaLikes,
        deltaViews,
        postId,
      );
    } catch {
      continue;
    }
    sseHub.broadcast({
      type: 'engagement',
      postId,
      counts: readCounts(db, postId),
      delta: { likes: deltaLikes, views: deltaViews },
    });
  }
}

function tick(db: DatabaseSync): void {
  if (!state.enabled) return;
  const now = Date.now();

  if (sseHub.clientCount() > 0) state.lastActiveAt = now;
  if (now - state.lastActiveAt > IDLE_AFTER_MS) return;

  if (now >= state.nextPostAt) {
    generateLivePost(db);
    state.nextPostAt = now + rand(POST_MIN_MS, POST_MAX_MS);
  }

  if (now >= state.nextDriftAt) {
    driftEngagement(db);
    state.nextDriftAt = now + rand(6_000, 14_000);
  }

  if (state.reactions.length > 0) {
    const due = state.reactions.filter((reaction) => reaction.dueAt <= now);
    if (due.length > 0) {
      state.reactions = state.reactions.filter((reaction) => reaction.dueAt > now);
      for (const reaction of due) applyReaction(db, reaction);
    }
  }
}

export function startSimulator(db: DatabaseSync): void {
  if (state.timer) return;

  let stored: string | null = null;
  try {
    stored = getAppState(db, 'sim_enabled');
  } catch {
    stored = null;
  }
  state.enabled = stored === null ? true : stored === '1';

  const now = Date.now();
  state.lastActiveAt = now;
  state.nextPostAt = now + rand(POST_MIN_MS, POST_MAX_MS);
  state.nextDriftAt = now + rand(6_000, 12_000);
  state.timer = setInterval(() => tick(db), TICK_MS);
}

export function stopSimulator(): void {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  state.reactions = [];
}
