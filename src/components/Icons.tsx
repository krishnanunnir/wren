/**
 * Wren — icon set.
 *
 * 24-unit grid, drawn at 20px in the timeline, 1.75px stroke, round caps and
 * joins, `fill: none`, `currentColor`. Icons are inline SVG components: never
 * an icon font, never an emoji, never a bitmap.
 *
 * Every icon accepts `filled` so a toggle can change fill *and* weight, not
 * only hue — colour alone is never the signal.
 */

import type { ReactNode } from 'react';

export interface IconProps {
  className?: string;
  filled?: boolean;
  size?: number;
}

interface FrameProps extends IconProps {
  children: ReactNode;
}

function Frame({ children, className, filled = false, size = 20 }: FrameProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      focusable="false"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* brand                                                                       */
/* -------------------------------------------------------------------------- */

const MARK_PATH = 'M3.6 6.4 L9.9 25.6 L16 9.2 L22.1 25.6 L28.4 6.4';

export interface WrenMarkProps {
  className?: string;
  size?: number;
  /** Pass a string to expose the mark as a labelled image; omit to hide it. */
  label?: string;
}

/**
 * The letter W as one continuous stroke. Single path, no curves, no counters,
 * no gradients. Legible at 16px in a favicon and at 96px on a landing page
 * without a second, simplified version.
 */
export function WrenMark({ className, size = 32, label }: WrenMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path
        d={MARK_PATH}
        fill="none"
        stroke="currentColor"
        strokeWidth={6.2}
        strokeLinecap="butt"
        strokeLinejoin="miter"
        strokeMiterlimit={10}
      />
    </svg>
  );
}

export interface WrenTileProps {
  className?: string;
  size?: number;
  label?: string;
}

/** App tile: 32-grid, corner radius 7.2, brand fill, white mark at 62% scale. */
export function WrenTile({ className, size = 32, label = 'Wren' }: WrenTileProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={label}
      focusable="false"
    >
      <rect width="32" height="32" rx="7.2" fill="var(--color-brand)" />
      <g transform="translate(6.2 7.4) scale(0.62)">
        <path
          d={MARK_PATH}
          fill="none"
          stroke="#ffffff"
          strokeWidth={6.2}
          strokeLinecap="butt"
          strokeLinejoin="miter"
          strokeMiterlimit={10}
        />
      </g>
    </svg>
  );
}

export interface VerifiedBadgeProps {
  className?: string;
  type?: 'blue' | 'gold';
  size?: number;
}

/**
 * One blue and one gold in the whole product. The gold is antique (`#C08A12`)
 * because bright gold measures 1.92:1 on white and disappears as a silhouette.
 */
export function VerifiedBadge({ className, type = 'blue', size = 16 }: VerifiedBadgeProps) {
  const fill = type === 'gold' ? 'var(--color-verified-gold)' : 'var(--color-verified)';
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      role="img"
      aria-label={type === 'gold' ? 'Verified organization' : 'Verified account'}
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" fill={fill} />
      <path
        d="M7.8 12.3l2.9 2.9 5.5-6"
        fill="none"
        stroke="#ffffff"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* navigation                                                                  */
/* -------------------------------------------------------------------------- */

export function HomeIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M3.8 10.4 12 3.6l8.2 6.8V20a1.2 1.2 0 0 1-1.2 1.2h-4.3v-6.4H9.3v6.4H5a1.2 1.2 0 0 1-1.2-1.2v-9.6Z" />
    </Frame>
  );
}

export function ExploreIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 3.4a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 0 0 0-17.2ZM3.6 12h16.8M12 3.4c2.2 2.3 3.4 5.4 3.4 8.6S14.2 18.3 12 20.6c-2.2-2.3-3.4-5.4-3.4-8.6S9.8 5.7 12 3.4Z" />
    </Frame>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6.5 9.8a5.5 5.5 0 0 1 11 0c0 3.6 1.4 5.4 1.4 5.4H5.1s1.4-1.8 1.4-5.4ZM9.7 18.2a2.5 2.5 0 0 0 4.6 0" />
    </Frame>
  );
}

export function BookmarkIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6.7 4.7h10.6v15.1l-5.3-4-5.3 4V4.7Z" />
    </Frame>
  );
}

export function SlidersIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M3.6 7.6h3.9M12.3 7.6h8.1M3.6 16.4h8.1M16.5 16.4h3.9" />
      <circle cx="9.9" cy="7.6" r="2.2" />
      <circle cx="14.1" cy="16.4" r="2.2" />
    </Frame>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 4.1a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.7 20.2c.9-3.6 3.8-5.5 7.3-5.5s6.4 1.9 7.3 5.5" />
    </Frame>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M10.9 4.2a6.7 6.7 0 1 0 0 13.4 6.7 6.7 0 0 0 0-13.4ZM15.7 15.7l4.3 4.3" />
    </Frame>
  );
}

/* -------------------------------------------------------------------------- */
/* actions                                                                     */
/* -------------------------------------------------------------------------- */

export function ReplyIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M5.2 4.9h13.6a2.3 2.3 0 0 1 2.3 2.3v7.2a2.3 2.3 0 0 1-2.3 2.3h-7.4L6.9 20.3v-3.6H5.2a2.3 2.3 0 0 1-2.3-2.3V7.2a2.3 2.3 0 0 1 2.3-2.3Z" />
    </Frame>
  );
}

/**
 * 180°-rotation symmetric. That is what makes the half-spin in the design
 * system land back on the same silhouette; do not "fix" the asymmetry.
 */
export function RepostIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6.6 9.4V8.2a1.6 1.6 0 0 1 1.6-1.6h8.4M14.2 4.1l2.6 2.5-2.6 2.5M17.4 14.6v1.2a1.6 1.6 0 0 1-1.6 1.6H7.4M9.8 19.9l-2.6-2.5 2.6-2.5" />
    </Frame>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 20.4 10.7 19.2C6 14.9 3.1 12.3 3.1 9 3.1 6.3 5.2 4.2 7.9 4.2c1.5 0 3 .7 4.1 1.9 1.1-1.2 2.6-1.9 4.1-1.9 2.7 0 4.8 2.1 4.8 4.8 0 3.3-2.9 5.9-7.6 10.2L12 20.4Z" />
    </Frame>
  );
}

export function ShareIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 3.6v11.2M12 3.6 8.3 7.3M12 3.6l3.7 3.7M4.9 13.4v5.1a1.6 1.6 0 0 0 1.6 1.6h11a1.6 1.6 0 0 0 1.6-1.6v-5.1" />
    </Frame>
  );
}

export function ChartIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M4.6 4.2v14.4a1.2 1.2 0 0 0 1.2 1.2h14M8 15.4l3.4-4.2 3 2.6 4.6-6.2" />
    </Frame>
  );
}

export function PollIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6 19V10M12 19V5M18 19v-6" />
    </Frame>
  );
}

export function CodeIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M9.4 8.4 4.8 12l4.6 3.6M14.6 8.4 19.2 12l-4.6 3.6M13.4 5.4l-2.8 13.2" />
    </Frame>
  );
}

export function ImageIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M3.7 5.6h16.6v12.8H3.7V5.6ZM4.4 16.7 9.3 11.8l3.5 3.5 2.6-2.6 4.2 4.2" />
    </Frame>
  );
}

export function SparklesIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 3.4l1.9 4.7 4.7 1.9-4.7 1.9L12 16.6l-1.9-4.7-4.7-1.9 4.7-1.9L12 3.4Z" />
      <path d="M18.2 15.2l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9Z" />
    </Frame>
  );
}

export function MoreIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6.2 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0M10.8 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0M15.4 12a1.2 1.2 0 1 0 2.4 0 1.2 1.2 0 1 0-2.4 0" />
    </Frame>
  );
}

/* -------------------------------------------------------------------------- */
/* utility                                                                     */
/* -------------------------------------------------------------------------- */

export function CloseIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Frame>
  );
}

export function BackIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M19.4 12H4.9M4.9 12l5.6-5.6M4.9 12l5.6 5.6" />
    </Frame>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M14.6 5.6 8.2 12l6.4 6.4" />
    </Frame>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M9.4 5.6 15.8 12l-6.4 6.4" />
    </Frame>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M5.2 12.6l4.5 4.5 9.1-10.2" />
    </Frame>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 11.2v5" />
      <circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </Frame>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M9.6 4.8h4.8l-.7 5.4 2.5 2.5H7.8l2.5-2.5-.7-5.4ZM12 12.7v6.9" />
    </Frame>
  );
}

export function LinkIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M10.3 13.7a3.6 3.6 0 0 0 5.1 0l2.5-2.5a3.6 3.6 0 0 0-5.1-5.1l-1.4 1.4M13.7 10.3a3.6 3.6 0 0 0-5.1 0l-2.5 2.5a3.6 3.6 0 0 0 5.1 5.1l1.4-1.4" />
    </Frame>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M4.6 6.4h14.8v13.2H4.6V6.4ZM4.6 10.6h14.8M8.4 3.8v3.4M15.6 3.8v3.4" />
    </Frame>
  );
}

export function MapPinIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 20.6c3.3-3.6 5.1-6.4 5.1-8.6a5.1 5.1 0 0 0-10.2 0c0 2.2 1.8 5 5.1 8.6Z" />
      <circle cx="12" cy="11.8" r="1.9" />
    </Frame>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 5.2v13.6M5.2 12h13.6" />
    </Frame>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M4.9 6.9h14.2M9.5 6.9V4.6h5v2.3M6.9 6.9l.9 12.1a1.6 1.6 0 0 0 1.6 1.5h5.2a1.6 1.6 0 0 0 1.6-1.5l.9-12.1M10.4 10.7v6.1M13.6 10.7v6.1" />
    </Frame>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M8.6 5.2h9a1.4 1.4 0 0 1 1.4 1.4v9a1.4 1.4 0 0 1-1.4 1.4h-.4" />
      <path d="M4.8 9.4h8.4a1.4 1.4 0 0 1 1.4 1.4v8.4a1.4 1.4 0 0 1-1.4 1.4H4.8a1.4 1.4 0 0 1-1.4-1.4v-8.4a1.4 1.4 0 0 1 1.4-1.4Z" />
    </Frame>
  );
}

export function KeyboardIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M3.4 7.2h17.2a1.4 1.4 0 0 1 1.4 1.4v6.8a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 15.4V8.6a1.4 1.4 0 0 1 1.4-1.4Z" />
      <path d="M6.2 10.6h.02M9.4 10.6h.02M12.6 10.6h.02M15.8 10.6h.02M8.4 14h7.2" />
    </Frame>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M9.4 5.2v13.6M14.6 5.2v13.6" />
    </Frame>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M8.6 5.4l10 6.6-10 6.6V5.4Z" />
    </Frame>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M12 5.4c4.9 0 8.6 4.1 8.6 6.6 0 1.2-.9 2.8-2.4 4.2M5.8 7.4C4.2 8.8 3.4 10.7 3.4 12c0 2.5 3.7 6.6 8.6 6.6 1.4 0 2.7-.3 3.8-.9M14.5 12a2.5 2.5 0 0 1-3.4 2.4M4.2 4.2l15.6 15.6" />
    </Frame>
  );
}

export function QuoteIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M9.6 6.6H6.9A2.3 2.3 0 0 0 4.6 8.9v3.2a2.3 2.3 0 0 0 2.3 2.3h1.9a1 1 0 0 1 1 1v.3a2.6 2.6 0 0 1-2.6 2.6M19.4 6.6h-2.7a2.3 2.3 0 0 0-2.3 2.3v3.2a2.3 2.3 0 0 0 2.3 2.3h1.9a1 1 0 0 1 1 1v.3a2.6 2.6 0 0 1-2.6 2.6" />
    </Frame>
  );
}

export function ThreadIcon(props: IconProps) {
  return (
    <Frame {...props}>
      <path d="M4.8 5.8v12.4M8.6 6.6h10.6M8.6 12h10.6M8.6 17.4h7.2" />
    </Frame>
  );
}
