import { useEffect, useRef } from 'react';

export interface KeyboardShortcutHandlers {
  onNext?: () => void;
  onPrev?: () => void;
  onLike?: () => void;
  onRepost?: () => void;
  onReply?: () => void;
  onBookmark?: () => void;
  onCompose?: () => void;
  onSearch?: () => void;
  onHelp?: () => void;
  onEscape?: () => void;
  onGoHome?: () => void;
  onGoExplore?: () => void;
  onGoNotifications?: () => void;
  onGoBookmarks?: () => void;
  onGoLab?: () => void;
  disabled?: boolean;
}

const CHORD_WINDOW_MS = 800;

const GO_CHORDS: Record<string, keyof KeyboardShortcutHandlers> = {
  h: 'onGoHome',
  e: 'onGoExplore',
  n: 'onGoNotifications',
  b: 'onGoBookmarks',
  a: 'onGoLab',
};

const SINGLE_KEYS: Record<string, keyof KeyboardShortcutHandlers> = {
  j: 'onNext',
  k: 'onPrev',
  l: 'onLike',
  t: 'onRepost',
  r: 'onReply',
  b: 'onBookmark',
  n: 'onCompose',
  '/': 'onSearch',
  '?': 'onHelp',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return target.closest('[contenteditable="true"]') !== null;
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
  const latest = useRef(handlers);

  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    let chordAt = 0;

    const run = (event: KeyboardEvent, name: keyof KeyboardShortcutHandlers): boolean => {
      const handler = latest.current[name];
      if (typeof handler !== 'function') return false;
      event.preventDefault();
      handler();
      return true;
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (latest.current.disabled) return;
      if (event.isComposing) return;

      if (event.key === 'Escape') {
        chordAt = 0;
        latest.current.onEscape?.();
        return;
      }

      // Everything else stays out of the way while the user is writing.
      if (isTypingTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.repeat) return;

      const key = event.key.toLowerCase();

      if (chordAt > 0 && performance.now() - chordAt <= CHORD_WINDOW_MS) {
        chordAt = 0;
        const go = GO_CHORDS[key];
        if (go && run(event, go)) return;
      }
      chordAt = 0;

      if (key === 'g') {
        chordAt = performance.now();
        event.preventDefault();
        return;
      }

      const single = SINGLE_KEYS[key];
      if (single) run(event, single);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
