import { Modal } from './Modal';

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  label: string;
  separator?: string;
}

interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

const GROUPS: ShortcutGroup[] = [
  {
    title: 'Navigation',
    rows: [
      { keys: ['G', 'H'], label: 'Home' },
      { keys: ['G', 'E'], label: 'Explore' },
      { keys: ['G', 'N'], label: 'Notifications' },
      { keys: ['G', 'B'], label: 'Bookmarks' },
      { keys: ['/'], label: 'Search' },
      { keys: ['?'], label: 'This sheet' },
    ],
  },
  {
    title: 'Feed',
    rows: [
      { keys: ['J'], label: 'Next post' },
      { keys: ['K'], label: 'Previous post' },
      { keys: ['L'], label: 'Like' },
      { keys: ['T'], label: 'Repost' },
      { keys: ['R'], label: 'Reply' },
      { keys: ['B'], label: 'Bookmark' },
      { keys: ['Esc'], label: 'Close the top layer' },
    ],
  },
  {
    title: 'Composer',
    rows: [
      { keys: ['N'], label: 'New post' },
      { keys: ['Cmd', 'Enter'], label: 'Post or thread', separator: '+' },
      { keys: ['Esc'], label: 'Close the composer' },
    ],
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  return (
    <Modal open={open} title="Keyboard shortcuts" onClose={onClose} maxWidth={720}>
      <div className="grid gap-6 p-6 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3 className="text-xs font-semibold text-ink-secondary">{group.title}</h3>
            <dl className="mt-2 flex flex-col">
              {group.rows.map((row) => (
                <div
                  key={`${group.title}-${row.label}`}
                  className="flex items-center justify-between gap-3 border-b border-hairline py-2 last:border-b-0"
                >
                  <dt className="text-sm text-ink">{row.label}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {row.keys.map((key, index) => (
                      <span key={`${key}-${index}`} className="flex items-center gap-1">
                        {index > 0 && (
                          <span className="text-2xs text-ink-tertiary">
                            {row.separator ?? 'then'}
                          </span>
                        )}
                        <kbd className="inline-flex h-7 min-w-7 items-center justify-center rounded-xs border border-hairline-strong bg-sunken px-1.5 font-mono text-[12px] font-medium text-ink">
                          {key}
                        </kbd>
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="border-t border-hairline px-6 py-3 text-xs text-ink-secondary">
        On Windows and Linux, Ctrl works wherever Cmd does. Press Esc to close this sheet.
      </p>
    </Modal>
  );
}
