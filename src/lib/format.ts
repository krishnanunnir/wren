/**
 * Wren — display formatting.
 *
 * Counters are data, so they never jitter: `formatCompact` is the only place
 * a number becomes a string, and `formatRelativeTime` is the only place a
 * timestamp does. Both are pure and locale-pinned to `en-US` so the layout
 * does not change shape on a machine with a different default locale.
 */

const COUNT_FORMAT = new Intl.NumberFormat('en-US');
const COMPACT_FORMAT = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const MONTH_DAY_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});
const TIME_FORMAT = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const MONTH_DAY_YEAR_FORMAT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/** Below ten thousand the exact number is the story: `1,247`. */
const EXACT_LIMIT = 10_000;

/**
 * `1,247` below ten thousand, `12.4K` / `2.1M` above it, one decimal maximum,
 * trailing `.0` always stripped (`18K`, never `18.0K`).
 */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const value = Math.max(0, Math.round(n));
  if (value < EXACT_LIMIT) return COUNT_FORMAT.format(value);
  return COMPACT_FORMAT.format(value).replace(/\.0(?=[KMBT])/, '');
}

/**
 * `now` · `12s` · `4m` · `3h` · `2d` · `Dec 18`.
 * Anything older than a week gets a calendar date — a feed that says `63d`
 * is a feed nobody trusts.
 */
export function formatRelativeTime(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return 'now';
  const delta = Date.now() - epochMs;
  if (delta < 5_000) return 'now';

  const seconds = Math.floor(delta / 1_000);
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;

  return MONTH_DAY_FORMAT.format(epochMs);
}

/** `12:42 AM · Dec 28, 2026` — the tooltip and the detail view. */
export function formatFullDateTime(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '';
  return `${TIME_FORMAT.format(epochMs)} · ${MONTH_DAY_YEAR_FORMAT.format(epochMs)}`;
}

/**
 * Client-side read-time estimate, used to normalise dwell signals: a 4.2s
 * dwell on a 2.2s post is interest, on a 9s post it is a skip.
 *
 * 28ms per character is roughly 260 words per minute; media adds a flat
 * 2.2s of attention, a code card 3.5s. The floor matters — a two-word post
 * still needs a beat to be read and judged.
 */
export function estimateReadMs(
  content: string,
  hasMedia = false,
  hasCode = false,
): number {
  const base = content.length * 28;
  return Math.max(
    2200,
    base + (hasMedia ? 2200 : 0) + (hasCode ? 3500 : 0),
  );
}

export interface PostToken {
  type: 'text' | 'hashtag' | 'mention' | 'url';
  value: string;
}

/**
 * One left-to-right scan over the body. Handles `#hashtag`, `@mention`,
 * full URLs, and bare domains that end in a known TLD, so a link the author
 * typed without `https://` still renders as a link.
 *
 * No lookbehind — the preceding character is checked in code so Safari 15
 * does not throw a syntax error on the module.
 */
const SCAN_RE =
  /#[\p{L}\p{N}_]{1,64}|@[A-Za-z0-9_]{1,32}|(?:https?:\/\/|www\.)[^\s<>"'`]+|(?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:com|org|net|io|dev|app|ai|co|so|fm|gov|edu|sh|xyz|me|tv)\b[^\s<>"'`]*/giu;

const TRAILING_PUNCTUATION = /[.,;:!?'"”’)\]}…]+$/;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/** Strip sentence punctuation and unbalanced closers off the tail of a URL. */
function trimUrl(raw: string): string {
  let out = raw.replace(TRAILING_PUNCTUATION, '');
  // An opening paren inside the path makes one closing paren legitimate.
  const opens = (out.match(/\(/g) ?? []).length;
  const closes = (out.match(/\)/g) ?? []).length;
  while (closes > opens && out.endsWith(')')) {
    out = out.slice(0, -1).replace(TRAILING_PUNCTUATION, '');
  }
  return out;
}

/**
 * Split a post body into renderable tokens, preserving the original text
 * exactly in the `text` runs so `white-space: pre-wrap` still works.
 * Adjacent text runs are merged, empty runs are dropped.
 */
export function parsePostTokens(content: string): PostToken[] {
  const tokens: PostToken[] = [];
  if (!content) return tokens;

  let cursor = 0;

  const pushText = (value: string) => {
    if (!value) return;
    const last = tokens[tokens.length - 1];
    if (last && last.type === 'text') last.value += value;
    else tokens.push({ type: 'text', value });
  };

  SCAN_RE.lastIndex = 0;
  let match: RegExpExecArray | null = SCAN_RE.exec(content);

  while (match !== null) {
    const raw = match[0];
    const start = match.index;
    const before = start > 0 ? content[start - 1] : undefined;
    const head = raw[0] ?? '';

    let kind: PostToken['type'] | null = null;
    let value = raw;

    if (head === '#') {
      // `a#b` is not a tag; `&#39;` is not a tag either.
      if (!isWordChar(before) && before !== '&') kind = 'hashtag';
    } else if (head === '@') {
      if (!isWordChar(before) && before !== '@' && before !== '.') kind = 'mention';
    } else {
      // Not a link if it is glued to a word or is the domain of an email.
      if (!isWordChar(before) && before !== '@' && before !== '.' && before !== '/') {
        kind = 'url';
        value = trimUrl(raw);
      }
    }

    if (kind === null || value.length === 0) {
      SCAN_RE.lastIndex = start + 1;
      match = SCAN_RE.exec(content);
      continue;
    }

    pushText(content.slice(cursor, start));
    tokens.push({ type: kind, value });
    cursor = start + value.length;

    if (SCAN_RE.lastIndex === start) SCAN_RE.lastIndex = start + 1;
    match = SCAN_RE.exec(content);
  }

  pushText(content.slice(cursor));
  return tokens;
}
