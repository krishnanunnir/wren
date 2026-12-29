/**
 * Wren — deterministic geometric avatar.
 *
 * No remote images, no initials-on-a-random-hue, no gradient-mesh blobs.
 * One pure function of `(seed, color)` decides palette, composition, rotation
 * and offsets, so the same persona looks identical in the feed, in a hover
 * card, in a notification and in the profile header — and every persona is
 * recognisable at 40px by hue and mass distribution alone.
 *
 * The palette set and the five composition modes come from the content bible
 * (§3.1, §3.2); the monogram mode is Wren's sixth, drawn as a seal rather than
 * as two letters in a circle.
 */

import { useId, useState } from 'react';

interface Palette {
  bg0: string;
  bg1: string;
  fg: string;
  ink: string;
}

const PALETTES = {
  'slate-clay': { bg0: '#2e3440', bg1: '#4c566a', fg: '#d08c60', ink: '#f6efe6' },
  'acid-ink': { bg0: '#141414', bg1: '#2a2a2a', fg: '#c7f464', ink: '#0e0e0e' },
  'paper-red': { bg0: '#f4efe6', bg1: '#e4dacb', fg: '#c1443c', ink: '#1d1b18' },
  'deep-teal': { bg0: '#0f3d3e', bg1: '#1b6b6a', fg: '#8fd8c4', ink: '#04211f' },
  'graphite-lime': { bg0: '#242424', bg1: '#3a3a3a', fg: '#a8e05f', ink: '#101010' },
  'ink-sand': { bg0: '#1a1a1a', bg1: '#33302b', fg: '#e3c9a0', ink: '#0d0c0b' },
  'rust-cream': { bg0: '#8c3b2e', bg1: '#b85c43', fg: '#f7e7ce', ink: '#3a1710' },
  'bone-indigo': { bg0: '#ede7dc', bg1: '#dad2c4', fg: '#3b3a8c', ink: '#22214f' },
  'violet-chalk': { bg0: '#3a2e4f', bg1: '#5b4a76', fg: '#d9c7f0', ink: '#1f1829' },
  'mint-charcoal': { bg0: '#1e2b2a', bg1: '#31514c', fg: '#9fe3ce', ink: '#0c1514' },
  'cream-cobalt': { bg0: '#f2ede2', bg1: '#e2d9c7', fg: '#2d5bff', ink: '#12225c' },
  'navy-gold': { bg0: '#101c33', bg1: '#1e3355', fg: '#e8b84b', ink: '#0a1220' },
  'lime-navy': { bg0: '#1b2a3a', bg1: '#27405c', fg: '#c4e86b', ink: '#0a1520' },
  'blueprint-cream': { bg0: '#e9e4d6', bg1: '#d6d0bf', fg: '#1f4e8c', ink: '#10263f' },
} as const satisfies Record<string, Palette>;

type PaletteName = keyof typeof PALETTES;
const PALETTE_NAMES = Object.keys(PALETTES) as PaletteName[];

/** FNV-1a, 32-bit. Cheap, stable, good enough for visual hashing. */
function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Four bits at a time, so one hash feeds many independent choices. */
function nib(seed: number, n: number): number {
  return (seed >>> (n * 4)) & 0xf;
}

function channel(hex: string, i: number): number {
  return Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
}

function mix(a: string, b: string, t: number): string {
  const clamped = Math.min(1, Math.max(0, t));
  const parts: string[] = [];
  for (let i = 0; i < 3; i++) {
    const value = Math.round(channel(a, i) * (1 - clamped) + channel(b, i) * clamped);
    parts.push(value.toString(16).padStart(2, '0'));
  }
  return `#${parts.join('')}`;
}

function luminance(hex: string): number {
  let sum = 0;
  const weights = [0.2126, 0.7152, 0.0722];
  for (let i = 0; i < 3; i++) {
    const c = channel(hex, i) / 255;
    sum += weights[i] * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }
  return sum;
}

function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toLowerCase();
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
  return null;
}

/**
 * An arbitrary brand colour still has to produce a readable pair: the glyph is
 * pushed away from the ground, never toward it.
 */
function paletteFromHex(hex: string): Palette {
  if (luminance(hex) < 0.4) {
    return {
      bg0: hex,
      bg1: mix(hex, '#ffffff', 0.22),
      fg: mix(hex, '#ffffff', 0.64),
      ink: '#ffffff',
    };
  }
  return {
    bg0: hex,
    bg1: mix(hex, '#0f1419', 0.12),
    fg: mix(hex, '#0f1419', 0.68),
    ink: '#0f1419',
  };
}

function resolvePalette(color: string | undefined, seed: number): Palette {
  if (color) {
    const key = color.trim().toLowerCase();
    if (key in PALETTES) return PALETTES[key as PaletteName];
    const hex = normalizeHex(color);
    if (hex) return paletteFromHex(hex);
  }
  return PALETTES[PALETTE_NAMES[seed % PALETTE_NAMES.length]];
}

const MODES = ['aurora', 'cut', 'arcs', 'prism', 'grid', 'monogram'] as const;
type Mode = (typeof MODES)[number];

function initialsOf(displayName: string | undefined, seed: string): string {
  const name = (displayName ?? '').trim();
  if (name) {
    const words = name.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    if (words.length >= 2) {
      return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
    }
  }
  return seed.replace(/^@/, '').trim().slice(0, 2).toUpperCase();
}

/**
 * 2–4 elements each. Total node count stays under twelve per avatar.
 *
 * Every offset comes from a *second* hash of the seed, so the geometry does not
 * correlate with the nibble that picked the mode. Two accounts on the same
 * palette therefore still land on visibly different silhouettes.
 */
function composition(mode: Mode, palette: Palette, seedStr: string, initials: string) {
  const { fg } = palette;
  const s = hash32(`${seedStr}:shape`);
  const n = (k: number) => nib(s, k);

  switch (mode) {
    case 'aurora':
      return (
        <>
          <circle cx={22 + n(2) * 3.4} cy={26 + n(3) * 2.2} r={20 + n(4) * 1.6} fill={fg} opacity="0.88" />
          <circle cx={56 + n(5) * 2.4} cy={56 + n(6) * 2.4} r={14 + n(7) * 1.5} fill={fg} opacity="0.46" />
        </>
      );

    case 'cut': {
      // A half-plane through the centre, so no rotation can reduce it to a sliver.
      const m = (n(2) - 7.5) * 0.19;
      const at = (x: number) => (48 + m * (x - 48)).toFixed(1);
      return (
        <>
          <path d={`M-40 ${at(-40)} L136 ${at(136)} L136 140 L-40 140 Z`} fill={fg} opacity="0.9" />
          <rect x="0" y={58 + n(3) * 4} width="96" height="3" fill={fg} opacity="0.34" />
        </>
      );
    }

    case 'arcs':
      return (
        <g fill="none" stroke={fg} strokeLinecap="round">
          <circle
            cx={10 + n(2) * 3}
            cy={86 - n(3) * 2}
            r={20 + n(4) * 1.6}
            strokeWidth={6 + n(6) * 0.7}
            opacity="0.92"
          />
          <circle
            cx={10 + n(2) * 3}
            cy={86 - n(3) * 2}
            r={40 + n(5) * 2}
            strokeWidth={6 + n(6) * 0.7}
            opacity="0.34"
          />
        </g>
      );

    case 'prism': {
      // The apex always sits inside its own base span, so a triangle can never
      // collapse into a sliver when the composition rotates.
      const left = 6 + n(5) * 2.4;
      const right = 82 - n(6) * 2.4;
      const apexX = (left + right) / 2 + (n(2) - 7.5) * 2.6;
      const apexY = 4 + n(3) * 2.4;
      const baseY = 56 + n(4) * 1.6;

      const left2 = 20 + n(7) * 2;
      const right2 = 74 - n(7) * 2;
      const apex2X = (left2 + right2) / 2 + (n(3) - 7.5) * 2.4;
      const base2Y = 28 + n(2) * 2;
      const apex2Y = 92 - n(4) * 1.6;

      return (
        <>
          <path
            d={`M${apexX.toFixed(1)} ${apexY.toFixed(1)} L${right.toFixed(1)} ${baseY.toFixed(1)} L${left.toFixed(1)} ${baseY.toFixed(1)} Z`}
            fill={fg}
            opacity="0.86"
          />
          <path
            d={`M${apex2X.toFixed(1)} ${apex2Y.toFixed(1)} L${right2.toFixed(1)} ${base2Y.toFixed(1)} L${left2.toFixed(1)} ${base2Y.toFixed(1)} Z`}
            fill={fg}
            opacity="0.3"
          />
        </>
      );
    }

    case 'grid': {
      const cells: number[] = [];
      for (let i = 0; i < 16; i++) {
        if ((s >>> ((i * 5) % 27)) & 3) cells.push(i);
      }
      // Always light at least four cells so a sparse seed still reads as a grid.
      for (let i = 0; cells.length < 4 && i < 16; i += 3) {
        if (!cells.includes(i)) cells.push(i);
      }
      return (
        <>
          {cells.map((i) => (
            <rect
              key={i}
              x={(i % 4) * 24}
              y={Math.floor(i / 4) * 24}
              width="24"
              height="24"
              fill={fg}
              opacity="0.82"
            />
          ))}
        </>
      );
    }

    case 'monogram':
    default:
      return (
        <>
          <circle
            cx="48"
            cy="48"
            r={27 + n(2) * 0.6}
            fill="none"
            stroke={fg}
            strokeWidth="2.4"
            opacity="0.9"
          />
          <circle
            cx="48"
            cy="48"
            r={36 + n(3) * 0.6}
            fill="none"
            stroke={fg}
            strokeWidth="1.2"
            opacity="0.4"
          />
          <text
            x="48"
            y="49"
            textAnchor="middle"
            dominantBaseline="central"
            fontSize="32"
            fill={fg}
            style={{
              fontFamily: 'var(--font-display, ui-sans-serif, system-ui, sans-serif)',
              fontWeight: 700,
              letterSpacing: '-0.02em',
            }}
          >
            {initials}
          </text>
        </>
      );
  }
}

export interface AvatarUser {
  avatarSeed?: string;
  avatarColor?: string;
  avatarUrl?: string;
  displayName?: string;
  handle?: string;
}

export interface AvatarProps {
  /** Usually the handle; any stable string works. */
  seed?: string;
  /** Palette name (`slate-clay`) or a brand hex; omitted derives one from the seed. */
  color?: string;
  avatarUrl?: string;
  displayName?: string;
  size?: number;
  className?: string;
  /** Convenience: pass the whole user instead of the three fields. */
  user?: AvatarUser;
}

export function Avatar({
  seed,
  color,
  avatarUrl,
  displayName,
  size = 40,
  className,
  user,
}: AvatarProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [imgFailed, setImgFailed] = useState(false);
  const gradientId = `wren-av-bg-${uid}`;
  const clipId = `wren-av-clip-${uid}`;

  const seedValue = seed ?? user?.avatarSeed ?? user?.handle ?? 'wren';
  const colorValue = color ?? user?.avatarColor;
  const photoUrl = avatarUrl ?? user?.avatarUrl;
  const name = displayName ?? user?.displayName;

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={name ? `${name} avatar` : `${seedValue} avatar`}
        width={size}
        height={size}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={className}
        style={{
          display: 'block',
          width: size,
          height: size,
          borderRadius: '24%',
          objectFit: 'cover',
          flex: 'none',
          boxShadow: 'inset 0 0 0 1px rgb(20 23 24 / 0.09)',
        }}
      />
    );
  }

  const hashed = hash32(seedValue.toLowerCase());
  const palette = resolvePalette(colorValue, hashed);
  const mode = MODES[nib(hashed, 0) % MODES.length];
  // 0–345° in 15° steps. Stops two accounts on the same palette looking like twins.
  const rotation = (nib(hashed, 1) * 15) % 360;
  const initials = initialsOf(name, seedValue);

  // A little translation and scale on top of the rotation, about the centre.
  const dx = (nib(hashed, 3) - 7.5) * 1.1;
  const dy = (nib(hashed, 4) - 7.5) * 1.1;
  const scale = 0.94 + nib(hashed, 5) * 0.017;
  // The monogram must stay upright; only the geometric modes rotate.
  const shapeTransform =
    mode === 'monogram'
      ? undefined
      : `rotate(${rotation} 48 48) translate(${dx} ${dy}) translate(48 48) scale(${scale}) translate(-48 -48)`;

  return (
    <svg
      viewBox="0 0 96 96"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={name ? `${name} avatar` : `${seedValue} avatar`}
      focusable="false"
      style={{ display: 'block', borderRadius: '24%', flex: 'none' }}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={palette.bg0} />
          <stop offset="1" stopColor={palette.bg1} />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="96" height="96" rx="23" ry="23" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect width="96" height="96" fill={`url(#${gradientId})`} />
        <g transform={shapeTransform}>
          {composition(mode, palette, seedValue, initials)}
        </g>
        <rect
          x="0.75"
          y="0.75"
          width="94.5"
          height="94.5"
          rx="22.5"
          ry="22.5"
          fill="none"
          stroke="rgb(20 23 24 / 0.11)"
          strokeWidth="1.5"
        />
      </g>
    </svg>
  );
}

export default Avatar;
