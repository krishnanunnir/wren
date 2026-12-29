/**
 * Wren — post attachments.
 *
 * Every visual here is generated SVG: no remote images, no placeholder
 * services, no matplotlib debris. Charts are drawn on a light editorial paper
 * with one series, four horizontal gridlines and exactly one annotation,
 * because a chart with a legend is a chart that did not decide what to say.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CodeCard, CommunityNote, LinkCard, MediaItem } from '../../shared/types.ts';
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  InfoIcon,
  LinkIcon,
} from './Icons';

/* -------------------------------------------------------------------------- */
/* shared canvas                                                               */
/* -------------------------------------------------------------------------- */

const W = 640;
const PAPER = '#fafbf9';
const CARD = '#ffffff';
const GRID_LINE = '#dfe3dc';
const RULE = '#c8cfc4';
const INK = '#141718';
const INK_2 = '#4b545c';
const INK_3 = '#606a73';
const TRACK = '#f2f3ef';
const DEFAULT_ACCENT = '#0e6b58';

const NUM = new Intl.NumberFormat('en-US');

function heightFor(aspect: number | undefined): number {
  const safe = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 1.65;
  return Math.round(W / Math.min(2.4, Math.max(0.7, safe)));
}

function accentOf(item: MediaItem): string {
  return item.accent ?? DEFAULT_ACCENT;
}

/** Deterministic 0..1 stream from a seed. No Math.random anywhere. */
function seeded(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let state = h >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function mixHex(a: string, b: string, t: number): string {
  const parse = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const parts: string[] = [];
  for (let i = 0; i < 3; i++) {
    const v = Math.round(parse(a, i) * (1 - t) + parse(b, i) * t);
    parts.push(v.toString(16).padStart(2, '0'));
  }
  return `#${parts.join('')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Series {
  labels: string[];
  values: number[];
}

function buildSeries(item: MediaItem, count = 6): Series {
  const data = item.data;
  const labels = data?.labels ?? [];
  const values = data?.values ?? [];

  if (values.length >= 2) {
    return {
      labels: values.map((_, i) => labels[i] ?? `#${i + 1}`),
      values: values.slice(0, 10),
    };
  }

  const rand = seeded(`${item.seed}:series`);
  const start = Math.floor(rand() * 6);
  const n = Math.min(10, Math.max(3, count));
  const out: number[] = [];
  let current = 24 + rand() * 30;
  for (let i = 0; i < n; i++) {
    current = Math.max(4, current + (rand() - 0.35) * 22);
    out.push(Math.round(current * 10) / 10);
  }
  return {
    labels: out.map((_, i) => labels[i] ?? MONTHS[(start + i) % 12]),
    values: out,
  };
}

function formatValue(value: number, unit?: string): string {
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  const text = Math.abs(rounded) >= 1000 ? NUM.format(rounded) : String(rounded);
  return unit ? `${text}${unit}` : text;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function Title({ title, subtitle }: { title?: string; subtitle?: string }) {
  return (
    <>
      {title ? (
        <text x="32" y="38" fontSize="21" fontWeight={600} fill={INK} letterSpacing="-0.01em">
          {truncate(title, 46)}
        </text>
      ) : null}
      {subtitle ? (
        <text x="32" y="57" fontSize="12.5" fill={INK_2}>
          {truncate(subtitle, 74)}
        </text>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* chart_line                                                                  */
/* -------------------------------------------------------------------------- */

type Fit = 'slice' | 'meet';

interface ArtProps {
  item: MediaItem;
  fit?: Fit;
}

function ChartLine({ item, fit = 'slice' }: ArtProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `ln-${uid}`;
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const series = buildSeries(item);
  const top = item.title ? 78 : 40;
  const padL = 44;
  const padR = 26;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = h - top - padB;

  const values = series.values;
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = rawMax - rawMin || Math.max(1, rawMax * 0.25);
  const min = rawMin - span * 0.16;
  const max = rawMax + span * 0.16;

  const x = (i: number) => padL + (i * plotW) / Math.max(1, values.length - 1);
  const y = (v: number) => top + plotH - ((v - min) / (max - min || 1)) * plotH;

  const line = values
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${x(values.length - 1).toFixed(1)} ${(top + plotH).toFixed(1)} L${padL} ${(top + plotH).toFixed(1)} Z`;

  // Annotate an interior peak when there is one — a callout pinned to the first
  // or last point collides with the axis it is trying to explain.
  let peakIndex = values.length - 1;
  let peakValue = -Infinity;
  for (let i = 1; i < values.length - 1; i++) {
    if (values[i] > peakValue) {
      peakValue = values[i];
      peakIndex = i;
    }
  }
  const label = item.data?.caption ?? item.data?.unit ?? '';

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={accent} stopOpacity="0.16" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width={W} height={h} fill={PAPER} />
      <Title title={item.title} subtitle={item.subtitle} />

      {[0, 1 / 3, 2 / 3, 1].map((t) => {
        const gy = top + plotH * t;
        return (
          <g key={t}>
            <line x1={padL} y1={gy} x2={W - padR} y2={gy} stroke={GRID_LINE} strokeWidth="1" />
            <text x={padL - 10} y={gy + 4} fontSize="10.5" fill={INK_3} textAnchor="end">
              {formatValue(max - (max - min) * t, item.data?.unit)}
            </text>
          </g>
        );
      })}

      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={accent}
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {values.map((v, i) => (
        <text
          key={`x-${i}`}
          x={x(i)}
          y={top + plotH + 20}
          fontSize="10.5"
          fill={INK_3}
          textAnchor="middle"
        >
          {truncate(series.labels[i] ?? '', 7)}
        </text>
      ))}

      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="4" fill={PAPER} stroke={accent} strokeWidth="2.4" />

      {peakIndex >= 0 ? (
        <g>
          <line
            x1={x(peakIndex)}
            y1={y(values[peakIndex]) - 8}
            x2={x(peakIndex)}
            y2={Math.max(top + 14, y(values[peakIndex]) - 46)}
            stroke={accent}
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />
          <rect
            x={Math.min(W - 150, Math.max(padL, x(peakIndex) - 46))}
            y={Math.max(top + 2, y(values[peakIndex]) - 68)}
            width={92}
            height={22}
            rx="6"
            fill={CARD}
            stroke={RULE}
          />
          <text
            x={Math.min(W - 150, Math.max(padL, x(peakIndex) - 46)) + 8}
            y={Math.max(top + 2, y(values[peakIndex]) - 68) + 15}
            fontSize="10.5"
            fill={INK_2}
            fontWeight={600}
          >
            {label ? `${label} ${formatValue(values[peakIndex], '')}` : formatValue(values[peakIndex], item.data?.unit)}
          </text>
          <circle cx={x(peakIndex)} cy={y(values[peakIndex])} r="4" fill={accent} />
        </g>
      ) : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* chart_bar                                                                   */
/* -------------------------------------------------------------------------- */

function ChartBar({ item, fit = 'slice' }: ArtProps) {
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const series = buildSeries(item, 5);
  const rows = Math.min(6, Math.max(3, series.values.length));
  const top = item.title ? 84 : 44;
  const padL = 32;
  const labelW = 104;
  const valueW = 58;
  const trackX = padL + labelW;
  const trackW = W - trackX - valueW - 16;
  const rowH = (h - top - 34) / rows;
  const barH = Math.min(22, rowH * 0.56);
  // Percentages scale to the full track, not to the largest slice: a bar that
  // fills the row while reading "42%" is a chart that lies.
  const max =
    item.data?.unit === '%'
      ? 100
      : Math.max(...series.values.slice(0, rows)) || 1;

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <rect width={W} height={h} fill={PAPER} />
      <Title title={item.title} subtitle={item.subtitle} />

      {series.values.slice(0, rows).map((value, i) => {
        const cy = top + i * rowH + rowH / 2;
        const width = Math.max(6, (value / max) * trackW);
        return (
          <g key={`${series.labels[i]}-${i}`}>
            <text x={padL} y={cy + 4} fontSize="11.5" fill={INK_2}>
              {truncate(series.labels[i] ?? '', 15)}
            </text>
            <rect x={trackX} y={cy - barH / 2} width={trackW} height={barH} rx="4" fill={TRACK} />
            <rect
              x={trackX}
              y={cy - barH / 2}
              width={width}
              height={barH}
              rx="4"
              fill={accent}
              opacity={i === 0 ? 1 : 0.82}
            />
            <text
              x={W - 16}
              y={cy + 4}
              fontSize="11.5"
              fontWeight={600}
              fill={INK}
              textAnchor="end"
            >
              {formatValue(value, item.data?.unit)}
            </text>
          </g>
        );
      })}

      <line x1={padL} y1={h - 22} x2={W - 16} y2={h - 22} stroke={GRID_LINE} strokeWidth="1" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* diagram_arch                                                                */
/* -------------------------------------------------------------------------- */

function DiagramArch({ item, fit = 'slice' }: ArtProps) {
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const provided = item.data?.nodes ?? [];
  const nodes =
    provided.length >= 2
      ? provided.slice(0, 5)
      : ['Client', 'Edge', 'Ranker', 'SQLite', 'SSE'].slice(0, 4);

  const padX = 34;
  const gap = 26;
  const count = nodes.length;
  const boxW = (W - padX * 2 - gap * (count - 1)) / count;
  const boxH = Math.min(96, h * 0.34);
  const top = item.title ? h * 0.5 - boxH / 2 + 12 : h * 0.5 - boxH / 2;

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <rect width={W} height={h} fill={PAPER} />
      <Title title={item.title} subtitle={item.subtitle} />

      {nodes.map((node, i) => {
        const bx = padX + i * (boxW + gap);
        const isFirst = i === 0;
        const cy = top + boxH / 2;
        return (
          <g key={`${node}-${i}`}>
            <rect
              x={bx}
              y={top}
              width={boxW}
              height={boxH}
              rx="9"
              fill={isFirst ? mixHex(accent, '#ffffff', 0.9) : CARD}
              stroke={isFirst ? mixHex(accent, '#ffffff', 0.45) : RULE}
              strokeWidth="1.5"
            />
            <text
              x={bx + boxW / 2}
              y={top + boxH / 2 + (item.data?.labels?.[i] ? -3 : 4)}
              fontSize="11.5"
              fontWeight={600}
              fill={INK}
              textAnchor="middle"
            >
              {truncate(node, Math.max(8, Math.floor(boxW / 7)))}
            </text>
            {item.data?.labels?.[i] ? (
              <text
                x={bx + boxW / 2}
                y={top + boxH / 2 + 14}
                fontSize="9.5"
                fill={INK_2}
                textAnchor="middle"
              >
                {truncate(item.data.labels[i], Math.max(9, Math.floor(boxW / 5.6)))}
              </text>
            ) : null}

            {i < count - 1 ? (
              <path
                d={`M${bx + boxW + 7} ${cy - 5} L${bx + boxW + 13} ${cy} L${bx + boxW + 7} ${cy + 5}`}
                stroke={INK_3}
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            ) : null}
          </g>
        );
      })}

      {item.data?.caption ? (
        <text x={padX} y={h - 20} fontSize="10.5" fill={INK_3}>
          {truncate(item.data.caption, 84)}
        </text>
      ) : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* ui_compare                                                                  */
/* -------------------------------------------------------------------------- */

function wireframeBlocks(accent: string, dense: boolean, seed: string) {
  const rand = seeded(`${seed}:${dense ? 'after' : 'before'}`);
  const out: Array<{ x: number; y: number; w: number; h: number; fill: string; o: number }> = [];
  let cursor = 34;
  const count = dense ? 5 : 4;
  for (let i = 0; i < count; i++) {
    const bh = i === 0 ? 20 : 10 + Math.round(rand() * 6);
    out.push({
      x: 18,
      y: cursor,
      w: 40 + rand() * 120,
      h: bh,
      fill: i === 0 ? INK : INK_3,
      o: i === 0 ? 0.72 : 0.28,
    });
    cursor += bh + 12;
  }
  out.push({ x: 18, y: cursor + 4, w: 96, h: 26, fill: accent, o: dense ? 0.9 : 0.14 });
  return out;
}

function UiCompare({ item, fit = 'slice' }: ArtProps) {
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const padX = 32;
  const gap = 16;
  const panelW = (W - padX * 2 - gap) / 2;
  const top = item.title ? 84 : 48;
  const panelH = h - top - 30;
  const left = item.data?.leftLabel ?? 'Before';
  const right = item.data?.rightLabel ?? 'After';

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <rect width={W} height={h} fill={PAPER} />
      <Title title={item.title} subtitle={item.subtitle} />

      {[
        { x: padX, label: left, dense: false },
        { x: padX + panelW + gap, label: right, dense: true },
      ].map((panel, panelIndex) => (
        <g key={panelIndex}>
          <rect
            x={panel.x}
            y={top}
            width={panelW}
            height={panelH}
            rx="10"
            fill={CARD}
            stroke={panelIndex === 1 ? mixHex(accent, '#ffffff', 0.55) : RULE}
            strokeWidth="1.5"
          />
          <text
            x={panel.x + 16}
            y={top + 20}
            fontSize="9.5"
            fontWeight={700}
            fill={panelIndex === 1 ? accent : INK_3}
            letterSpacing="0.06em"
          >
            {panel.label}
          </text>
          {wireframeBlocks(accent, panel.dense, item.seed).map((block, i) => (
            <rect
              key={`${panel.label}-${i}`}
              x={panel.x + block.x}
              y={top + 30 + block.y}
              width={Math.min(block.w, panelW - 36)}
              height={block.h}
              rx="4"
              fill={block.fill}
              opacity={block.o}
            />
          ))}
        </g>
      ))}

      {item.data?.caption ? (
        <text x={padX} y={h - 12} fontSize="10.5" fill={INK_3}>
          {truncate(item.data.caption, 84)}
        </text>
      ) : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* editorial_art                                                               */
/* -------------------------------------------------------------------------- */

function EditorialArt({ item, fit = 'slice' }: ArtProps) {
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const rand = seeded(`${item.seed}:art`);

  const bandH = 56;
  const artH = h - bandH;
  const ground = mixHex(accent, '#ffffff', 0.93);
  const band = mixHex(accent, '#ffffff', 0.85);
  const land = mixHex(accent, '#0f1419', 0.42);
  const horizon = artH * (0.54 + rand() * 0.1);
  const sunR = Math.min(artH, W) * (0.14 + rand() * 0.06);
  const sunX = W * (0.28 + rand() * 0.36);

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <rect width={W} height={h} fill={ground} />
      <rect y={h - bandH} width={W} height={bandH} fill={band} />

      {/* sun: two flat discs, no gradient */}
      <circle cx={sunX} cy={horizon - sunR * 0.5} r={sunR} fill={accent} opacity="0.2" />
      <circle cx={sunX} cy={horizon - sunR * 0.5} r={sunR * 0.58} fill={accent} opacity="0.38" />

      {/* land */}
      <path
        d={`M0 ${horizon} L${W} ${horizon - 20} L${W} ${artH} L0 ${artH} Z`}
        fill={land}
        opacity="0.22"
      />

      {/* four rails converging toward the vanishing point */}
      {[0, 1, 2, 3].map((i) => {
        const x0 = W * (0.12 + i * 0.25);
        const x1 = sunX + (x0 - sunX) * 0.16;
        return (
          <line
            key={i}
            x1={x0}
            y1={artH}
            x2={x1}
            y2={horizon + 3}
            stroke={INK}
            strokeWidth="1.4"
            opacity="0.16"
          />
        );
      })}

      <line
        x1="0"
        y1={horizon}
        x2={W}
        y2={horizon - 20}
        stroke={INK}
        strokeWidth="1.5"
        opacity="0.5"
      />
      {/* open frame: top and sides only, so the rails can run off the bottom */}
      <path
        d={`M24 ${artH - 20} V24 H${W - 24} V${artH - 20}`}
        fill="none"
        stroke={INK}
        strokeWidth="1"
        opacity="0.14"
      />
      {item.title ? (
        <text x="30" y={h - 34} fontSize="15" fontWeight={600} fill={INK} letterSpacing="-0.01em">
          {truncate(item.title, 52)}
        </text>
      ) : null}
      {item.subtitle ? (
        <text x="30" y={h - 16} fontSize="11" fill={INK_2}>
          {truncate(item.subtitle, 70)}
        </text>
      ) : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* metric_card                                                                 */
/* -------------------------------------------------------------------------- */

function MetricCard({ item, fit = 'slice' }: ArtProps) {
  const h = heightFor(item.aspect);
  const accent = accentOf(item);
  const rand = seeded(`${item.seed}:metric`);
  const series = buildSeries(item, 8);
  const raw = item.data?.values?.[0];
  const value = typeof raw === 'number' ? raw : 48 + rand() * 46;
  const delta = (rand() * 24 - 6).toFixed(1);
  const positive = Number(delta) >= 0;
  const unit = item.data?.unit ?? '%';

  const chartTop = h * 0.56;
  const chartH = h - chartTop - 28;
  const values = series.values;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i: number) => 32 + (i * (W - 64)) / Math.max(1, values.length - 1);
  const y = (v: number) => chartTop + chartH - ((v - min) / (max - min || 1)) * chartH;
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio={fit === 'meet' ? 'xMidYMid meet' : 'xMidYMid slice'}
      style={{ display: 'block', width: '100%', height: '100%' }}
      aria-hidden="true"
    >
      <rect width={W} height={h} fill={PAPER} />
      <rect x="0" y="0" width={W} height="4" fill={accent} />

      <text x="32" y="46" fontSize="11.5" fontWeight={600} fill={INK_2} letterSpacing="0.02em">
        {truncate(item.title ?? 'Measured', 44)}
      </text>

      <text x="32" y={h * 0.42} fontSize={Math.min(84, h * 0.3)} fontWeight={700} fill={INK} letterSpacing="-0.03em">
        {formatValue(value, unit)}
      </text>

      <g transform={`translate(32 ${h * 0.42 + 18})`}>
        <rect
          width="72"
          height="22"
          rx="6"
          fill={positive ? '#e2f8ef' : '#feecee'}
        />
        <text
          x="36"
          y="15"
          fontSize="11"
          fontWeight={600}
          textAnchor="middle"
          fill={positive ? '#007a54' : '#c31c26'}
        >
          {positive ? '↑' : '↓'} {Math.abs(Number(delta))}%
        </text>
      </g>

      <text x={W - 32} y="46" fontSize="10.5" fill={INK_3} textAnchor="end">
        {truncate(item.subtitle ?? 'last 8 periods', 34)}
      </text>

      <line x1="32" y1={chartTop + chartH} x2={W - 32} y2={chartTop + chartH} stroke={GRID_LINE} strokeWidth="1" />
      <path d={line} fill="none" stroke={accent} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="3.6" fill={accent} />

      {item.data?.caption ? (
        <text x="32" y={h - 10} fontSize="10.5" fill={INK_3}>
          {truncate(item.data.caption, 80)}
        </text>
      ) : null}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* artwork switch                                                              */
/* -------------------------------------------------------------------------- */

function MediaArtwork({ item, fit }: ArtProps) {
  // Photography crops; data does not. A chart sliced to fill a 1:1 tile loses
  // half its axis, so every data visual is letterboxed on its own paper ground
  // and only the editorial art is allowed to bleed.
  const resolved: Fit = fit ?? (item.kind === 'editorial_art' ? 'slice' : 'meet');

  switch (item.kind) {
    case 'chart_line':
      return <ChartLine item={item} fit={resolved} />;
    case 'chart_bar':
      return <ChartBar item={item} fit={resolved} />;
    case 'diagram_arch':
      return <DiagramArch item={item} fit={resolved} />;
    case 'ui_compare':
      return <UiCompare item={item} fit={resolved} />;
    case 'metric_card':
      return <MetricCard item={item} fit={resolved} />;
    case 'editorial_art':
    default:
      return <EditorialArt item={item} fit={resolved} />;
  }
}

/* -------------------------------------------------------------------------- */
/* MediaGrid                                                                   */
/* -------------------------------------------------------------------------- */

export interface MediaGridProps {
  items?: MediaItem[];
  /** Alias accepted so callers can pass the post field directly. */
  media?: MediaItem[];
  onOpenLightbox?: (index: number) => void;
  onOpen?: (index: number) => void;
}

export function MediaGrid({ items, media, onOpenLightbox, onOpen }: MediaGridProps) {
  const list = items ?? media ?? [];
  if (list.length === 0) return null;

  const open = onOpenLightbox ?? onOpen;
  const visible = list.slice(0, 4);
  const count = visible.length;
  const single = count === 1 ? visible[0] : null;

  return (
    <div
      className={`media media--${count}`}
      style={single ? { aspectRatio: String(Math.min(2.2, Math.max(0.85, single.aspect || 1.65))) } : undefined}
    >
      {visible.map((item, index) => (
        <button
          key={`${item.seed}-${index}`}
          type="button"
          className="media__tile"
          style={{ background: PAPER }}
          onClick={() => open?.(index)}
          aria-label={`${index + 1} of ${count}: ${item.alt || item.title || 'Attachment'}`}
        >
          <MediaArtwork item={item} />
          {item.alt ? <span className="media__alt">ALT</span> : null}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* MediaLightbox                                                               */
/* -------------------------------------------------------------------------- */

export interface MediaLightboxProps {
  items?: MediaItem[];
  /** Alias accepted so callers can pass the post field directly. */
  media?: MediaItem[];
  index: number;
  onClose: () => void;
  onNavigate?: (next: number) => void;
}

export function MediaLightbox({
  items,
  media,
  index,
  onClose,
  onNavigate,
}: MediaLightboxProps) {
  const list = items ?? media ?? [];
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, list.length - 1));
  const item = list[safeIndex];
  const canNavigate = list.length > 1 && typeof onNavigate === 'function';

  const go = useCallback(
    (next: number) => {
      if (!onNavigate) return;
      onNavigate((next + list.length) % list.length);
    },
    [list.length, onNavigate],
  );

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowLeft' && canNavigate) {
        event.preventDefault();
        go(safeIndex - 1);
        return;
      }
      if (event.key === 'ArrowRight' && canNavigate) {
        event.preventDefault();
        go(safeIndex + 1);
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [canNavigate, go, safeIndex, onClose]);

  if (!item) return null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Attachment ${safeIndex + 1} of ${list.length}`}
      className="fade-in"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 'var(--z-modal)',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--color-scrim)',
        padding: '24px',
      }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{ position: 'relative', width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}
      >
        <div
          style={{
            width: 'min(1100px, 88vw)',
            maxWidth: '88vw',
            maxHeight: '88vh',
            aspectRatio: `${W} / ${heightFor(item.aspect)}`,
          }}
        >
          <MediaArtwork item={item} fit="meet" />
        </div>

        <span
          className="num"
          style={{
            position: 'absolute',
            top: 4,
            left: 4,
            padding: '2px 8px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgb(15 20 25 / 0.55)',
            color: '#ffffff',
            fontSize: '0.8125rem',
            fontWeight: 500,
          }}
        >
          {safeIndex + 1} / {list.length}
        </span>

        {item.alt ? (
          <p
            style={{
              position: 'absolute',
              left: 4,
              bottom: 4,
              maxWidth: 'min(720px, 80vw)',
              margin: 0,
              padding: '8px 12px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgb(15 20 25 / 0.55)',
              color: '#ffffff',
              fontSize: '0.8125rem',
              lineHeight: '1rem',
            }}
          >
            {item.alt}
          </p>
        ) : null}

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 44,
            height: 44,
            display: 'grid',
            placeItems: 'center',
            borderRadius: 'var(--radius-pill)',
            background: 'rgb(15 20 25 / 0.55)',
            color: '#ffffff',
          }}
        >
          <CloseIcon size={22} />
        </button>

        {canNavigate ? (
          <>
            <button
              type="button"
              onClick={() => go(safeIndex - 1)}
              aria-label="Previous attachment"
              className="hidden md:grid"
              style={{
                position: 'absolute',
                left: 0,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 44,
                height: 44,
                placeItems: 'center',
                borderRadius: 'var(--radius-pill)',
                background: 'rgb(15 20 25 / 0.55)',
                color: '#ffffff',
              }}
            >
              <ChevronLeftIcon size={22} />
            </button>
            <button
              type="button"
              onClick={() => go(safeIndex + 1)}
              aria-label="Next attachment"
              className="hidden md:grid"
              style={{
                position: 'absolute',
                right: 0,
                top: '50%',
                transform: 'translateY(-50%)',
                width: 44,
                height: 44,
                placeItems: 'center',
                borderRadius: 'var(--radius-pill)',
                background: 'rgb(15 20 25 / 0.55)',
                color: '#ffffff',
              }}
            >
              <ChevronRightIcon size={22} />
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* CodeCardView                                                                */
/* -------------------------------------------------------------------------- */

type TokenClass = 'plain' | 'kw' | 'str' | 'num' | 'com' | 'fn';

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'of', 'in',
  'class', 'new', 'await', 'async', 'import', 'from', 'export', 'default', 'type', 'interface',
  'extends', 'implements', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'as',
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'INNER', 'ON', 'GROUP', 'ORDER', 'BY', 'LIMIT',
  'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'INDEX', 'WITH',
  'RECURSIVE', 'UNION', 'ALL', 'AND', 'OR', 'NOT', 'NULL', 'ASC', 'DESC', 'AS', 'PRAGMA',
  'def', 'elif', 'lambda', 'None', 'True', 'False', 'self', 'pass', 'yield', 'with',
  'func', 'package', 'struct', 'range', 'defer', 'go', 'chan', 'map', 'nil',
]);

const TOKEN_COLORS: Record<TokenClass, string> = {
  plain: INK,
  kw: '#0e6b58',
  str: '#0a6144',
  num: '#a35e0b',
  com: '#606a73',
  fn: '#141718',
};

interface LineToken {
  text: string;
  cls: TokenClass;
}

function tokenizeLine(line: string): LineToken[] {
  const out: LineToken[] = [];
  let i = 0;
  let buffer = '';

  const flush = () => {
    if (!buffer) return;
    out.push({ text: buffer, cls: 'plain' });
    buffer = '';
  };

  while (i < line.length) {
    const ch = line[i];

    // line comment
    if ((ch === '/' && line[i + 1] === '/') || ch === '#') {
      flush();
      out.push({ text: line.slice(i), cls: 'com' });
      break;
    }

    // string
    if (ch === '"' || ch === "'" || ch === '`') {
      flush();
      let j = i + 1;
      while (j < line.length && line[j] !== ch) {
        if (line[j] === '\\') j += 1;
        j += 1;
      }
      out.push({ text: line.slice(i, Math.min(j + 1, line.length)), cls: 'str' });
      i = j + 1;
      continue;
    }

    // number
    if (/[0-9]/.test(ch) && !/[\w$]/.test(line[i - 1] ?? '')) {
      flush();
      let j = i;
      while (j < line.length && /[0-9._eExXa-fA-F]/.test(line[j])) j += 1;
      out.push({ text: line.slice(i, j), cls: 'num' });
      i = j;
      continue;
    }

    // word
    if (/[A-Za-z_$]/.test(ch)) {
      flush();
      let j = i;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j += 1;
      const word = line.slice(i, j);
      const next = line[j];
      const cls: TokenClass = KEYWORDS.has(word) ? 'kw' : next === '(' ? 'fn' : 'plain';
      out.push({ text: word, cls });
      i = j;
      continue;
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return out.length > 0 ? out : [{ text: '', cls: 'plain' }];
}

function LanguagePill({ language }: { language: string }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 20,
        paddingInline: 6,
        borderRadius: 'var(--radius-xs)',
        background: 'var(--color-brand-tint)',
        color: 'var(--color-brand-ink)',
        fontSize: '0.6875rem',
        fontWeight: 700,
        letterSpacing: '0.02em',
        textTransform: 'uppercase',
        lineHeight: 1,
      }}
    >
      {language}
    </span>
  );
}

export interface CodeCardViewProps {
  card?: CodeCard;
  /** Alias accepted so callers can pass the post field directly. */
  code?: CodeCard;
}

export function CodeCardView({ card, code }: CodeCardViewProps) {
  const data = card ?? code;
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const source = data?.code ?? '';
  const lines = useMemo(() => source.replace(/\t/g, '  ').split('\n'), [source]);
  const highlight = useMemo(
    () => new Set(data?.highlightLines ?? []),
    [data?.highlightLines],
  );
  const collapsible = lines.length > 14;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
    } catch {
      const area = document.createElement('textarea');
      area.value = source;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
      } catch {
        // Nothing else to try.
      }
      document.body.removeChild(area);
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };

  if (!data) return null;

  return (
    <div className="code-card">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: 36,
          paddingInline: 12,
          borderBottom: '1px solid var(--color-code-border)',
        }}
      >
        <LanguagePill language={data.language} />
        {data.filename ? (
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: '0.8125rem',
              color: 'var(--color-ink-secondary)',
            }}
          >
            {data.filename}
          </span>
        ) : null}
        <button
          type="button"
          onClick={copy}
          aria-live="polite"
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 24,
            paddingInline: 8,
            borderRadius: 'var(--radius-sm)',
            color: copied ? 'var(--color-repost-ink)' : 'var(--color-ink-secondary)',
            fontSize: '0.75rem',
            fontWeight: 600,
            transition: 'color var(--dur-2) var(--ease-out)',
          }}
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div
        style={{
          position: 'relative',
          maxHeight: expanded || !collapsible ? 'none' : 214,
          overflow: 'hidden',
        }}
      >
        <pre
          className="text-[12px] sm:text-[13px]"
          style={{
            margin: 0,
            padding: '12px 0',
            overflowX: 'auto',
            overscrollBehaviorX: 'contain',
            fontFamily: 'var(--font-mono)',
            lineHeight: '20px',
            fontFeatureSettings: 'var(--font-feature-mono)',
            tabSize: 2,
          }}
        >
          <code style={{ display: 'block', width: 'max-content', minWidth: '100%' }}>
            {lines.map((line, index) => {
              const lineNo = index + 1;
              const isHot = highlight.has(lineNo);
              return (
                <span
                  key={lineNo}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '2.2ch auto',
                    gap: 12,
                    background: isHot ? 'color-mix(in oklab, var(--color-brand) 7%, transparent)' : undefined,
                    paddingLeft: 14,
                    paddingRight: 28,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="num"
                    style={{
                      color: 'var(--color-ink-faint)',
                      textAlign: 'right',
                      userSelect: 'none',
                    }}
                  >
                    {lineNo}
                  </span>
                  <span style={{ whiteSpace: 'pre' }}>
                    {tokenizeLine(line).map((token, tokenIndex) => (
                      <span
                        key={tokenIndex}
                        style={{
                          color: TOKEN_COLORS[token.cls],
                          fontWeight: token.cls === 'fn' ? 600 : undefined,
                          fontStyle: token.cls === 'com' ? 'italic' : undefined,
                        }}
                      >
                        {token.text}
                      </span>
                    ))}
                  </span>
                </span>
              );
            })}
          </code>
        </pre>

        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: 28,
            pointerEvents: 'none',
            background: 'linear-gradient(to left, var(--color-code-bg) 16%, transparent)',
          }}
        />

        {collapsible && !expanded ? (
          <div
            style={{
              position: 'absolute',
              inset: 'auto 0 0 0',
              height: 64,
              display: 'grid',
              placeItems: 'end center',
              paddingBottom: 8,
              background:
                'linear-gradient(to bottom, transparent, var(--color-code-bg) 62%)',
            }}
          >
            <button
              type="button"
              onClick={() => setExpanded(true)}
              style={{
                height: 26,
                paddingInline: 12,
                borderRadius: 'var(--radius-pill)',
                border: '1px solid var(--color-code-border)',
                background: 'var(--color-canvas)',
                color: 'var(--color-brand-ink)',
                fontSize: '0.75rem',
                fontWeight: 600,
              }}
            >
              Expand
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* LinkCardView                                                                */
/* -------------------------------------------------------------------------- */

export interface LinkCardViewProps {
  card?: LinkCard;
  /** Alias accepted so callers can pass the post field directly. */
  link?: LinkCard;
}

export function LinkCardView({ card, link }: LinkCardViewProps) {
  const data = card ?? link;
  if (!data) return null;
  const accent = data.color || DEFAULT_ACCENT;

  return (
    <a
      href={data.url}
      target="_blank"
      rel="noreferrer noopener"
      style={{
        display: 'block',
        marginTop: 12,
        border: '1px solid var(--color-hairline-strong)',
        borderRadius: 'var(--radius-lg)',
        overflow: 'hidden',
        background: 'var(--color-canvas)',
        transition: 'background-color var(--dur-2) var(--ease-out)',
      }}
      className="link-card"
    >
      <div style={{ height: 3, background: accent, opacity: 0.9 }} />
      <div style={{ padding: '10px 12px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            aria-hidden="true"
            style={{
              display: 'inline-grid',
              placeItems: 'center',
              width: 18,
              height: 18,
              borderRadius: 5,
              background: `color-mix(in oklab, ${accent} 14%, white)`,
              color: accent,
            }}
          >
            <LinkIcon size={12} />
          </span>
          <span style={{ fontSize: '0.8125rem', color: 'var(--color-ink-secondary)' }}>
            {data.host}
          </span>
        </div>

        <p
          style={{
            margin: '4px 0 0',
            fontSize: '0.9375rem',
            fontWeight: 600,
            lineHeight: '1.25rem',
            color: 'var(--color-ink)',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {data.title}
        </p>

        <p
          style={{
            margin: '2px 0 0',
            fontSize: '0.9375rem',
            lineHeight: '1.25rem',
            color: 'var(--color-ink-secondary)',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {data.description}
        </p>
      </div>
    </a>
  );
}

/* -------------------------------------------------------------------------- */
/* CommunityNoteView                                                           */
/* -------------------------------------------------------------------------- */

export interface CommunityNoteViewProps {
  note: CommunityNote;
}

export function CommunityNoteView({ note }: CommunityNoteViewProps) {
  return (
    <aside className="note">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: '0.8125rem',
          fontWeight: 700,
          color: 'var(--color-note-ink)',
        }}
      >
        <InfoIcon size={14} />
        Readers added context
      </div>

      <p
        style={{
          margin: '4px 0 0',
          fontSize: '0.875rem',
          lineHeight: 1.45,
          color: 'var(--color-note-body)',
        }}
      >
        {note.body}
      </p>

      {note.sources.length > 0 ? (
        <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 2 }}>
          {note.sources.map((source) => (
            <li key={source.url} style={{ fontSize: '0.8125rem', lineHeight: '1rem' }}>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer noopener"
                style={{
                  color: 'var(--color-brand-ink)',
                  fontWeight: 500,
                  textDecoration: 'underline',
                  textDecorationColor: 'var(--color-brand-ring)',
                  textUnderlineOffset: 2,
                }}
              >
                {source.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      <p
        style={{
          margin: '8px 0 0',
          fontSize: '0.75rem',
          color: 'var(--color-note-body)',
          opacity: 0.9,
        }}
        className="num"
      >
        {NUM.format(note.helpfulCount)} people found this helpful
      </p>
    </aside>
  );
}
