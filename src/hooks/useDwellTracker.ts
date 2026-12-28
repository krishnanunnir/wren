import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { SignalEvent } from '../../shared/types';
import { api } from '../lib/api';

export interface DwellTrackerOptions {
  postId: number;
  authorId: number;
  topics: string[];
  expectedReadMs: number;
  enabled?: boolean;
}

/** A card counts as read only when this much of it is on screen. */
const VISIBLE_RATIO = 0.55;
/** Below this the pause is scroll momentum, not reading. */
const DWELL_MIN_MS = 1500;
const SKIP_MIN_MS = 180;
const SKIP_MAX_MS = 750;

interface Tracked {
  onRatio: (visible: boolean) => void;
}

// One observer per page, not one per card: 200 cards would otherwise mean 200
// observers all firing on the same scroll frame.
const tracked = new Map<Element, Tracked>();
let sharedObserver: IntersectionObserver | null = null;

function observer(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null;
  if (sharedObserver) return sharedObserver;
  sharedObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const item = tracked.get(entry.target);
        if (!item) continue;
        item.onRatio(entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO);
      }
    },
    { root: null, rootMargin: '0px 0px -12% 0px', threshold: [0, VISIBLE_RATIO, 1] },
  );
  return sharedObserver;
}

function track(element: Element, item: Tracked): void {
  tracked.set(element, item);
  observer()?.observe(element);
}

function untrack(element: Element): void {
  tracked.delete(element);
  sharedObserver?.unobserve(element);
}

// One signal of each kind per post per session. Scrolling up and down over the
// same post must not compound its score.
const emitted = new Set<string>();

function once(key: string): boolean {
  if (emitted.has(key)) return false;
  emitted.add(key);
  return true;
}

export function useDwellTracker(
  ref: RefObject<HTMLElement | null>,
  opts: DwellTrackerOptions,
): void {
  const { postId, authorId, enabled = true } = opts;
  const latest = useRef({ topics: opts.topics, expectedReadMs: opts.expectedReadMs });

  useEffect(() => {
    latest.current = { topics: opts.topics, expectedReadMs: opts.expectedReadMs };
  }, [opts.topics, opts.expectedReadMs]);

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    if (typeof IntersectionObserver === 'undefined') return;

    let visible = false;
    let enteredAt = 0;
    let accumulated = 0;
    let interacted = false;

    const elapsed = (): number => accumulated + (visible ? performance.now() - enteredAt : 0);

    const send = (signal: SignalEvent): void => {
      try {
        void Promise.resolve(api.queueSignal(signal)).catch(() => undefined);
      } catch {
        // Signals are best effort; a dropped one must never break the feed.
      }
    };

    // A scroll-past is only a skip when the card actually left the viewport.
    // An unmount (tab switch, route change) never counts as one.
    const settle = (leaving: 'viewport' | 'unmount'): void => {
      const total = elapsed();
      if (total >= DWELL_MIN_MS) {
        if (!once(`${postId}:dwell`)) return;
        send({
          type: 'dwell',
          postId,
          authorId,
          topics: latest.current.topics,
          value: Math.round(total),
          expectedReadMs: latest.current.expectedReadMs,
        });
        return;
      }
      if (leaving === 'unmount') return;
      if (interacted) return;
      if (total < SKIP_MIN_MS || total > SKIP_MAX_MS) return;
      if (!once(`${postId}:skip`)) return;
      send({
        type: 'skip',
        postId,
        authorId,
        topics: latest.current.topics,
        value: Math.round(total),
      });
    };

    const item: Tracked = {
      onRatio(next: boolean) {
        if (next === visible) return;
        if (next) {
          visible = true;
          enteredAt = performance.now();
          return;
        }
        accumulated += performance.now() - enteredAt;
        visible = false;
        settle('viewport');
      },
    };

    const onVisibilityChange = (): void => {
      if (!document.hidden) return;
      if (!visible) return;
      accumulated += performance.now() - enteredAt;
      visible = false;
    };

    const onInteraction = (): void => {
      interacted = true;
    };

    track(element, item);
    element.addEventListener('pointerdown', onInteraction, { passive: true });
    element.addEventListener('keydown', onInteraction);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      element.removeEventListener('pointerdown', onInteraction);
      element.removeEventListener('keydown', onInteraction);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      untrack(element);
      if (visible) {
        accumulated += performance.now() - enteredAt;
        visible = false;
      }
      settle('unmount');
    };
  }, [ref, postId, authorId, enabled]);
}
