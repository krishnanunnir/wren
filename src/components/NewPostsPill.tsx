import type { Post, User } from '../../shared/types';
import { Avatar } from './Avatar';

export interface NewPostsPillProps {
  posts?: Post[];
  onReveal?: () => void;
  count?: number;
  onClick?: () => void;
}

function uniqueAuthors(posts: Post[], limit: number): User[] {
  const seen = new Set<number>();
  const authors: User[] = [];
  for (const post of posts) {
    if (seen.has(post.author.id)) continue;
    seen.add(post.author.id);
    authors.push(post.author);
    if (authors.length === limit) break;
  }
  return authors;
}

export function NewPostsPill({ posts, onReveal, count = 0, onClick }: NewPostsPillProps) {
  const total = posts && posts.length > 0 ? posts.length : count;
  const reveal = onReveal ?? onClick;
  if (total === 0 || !reveal) return null;

  const authors = posts ? uniqueAuthors(posts, 3) : [];

  return (
    <div className="mb-3 flex justify-center xl:hidden">
      <button
        type="button"
        onClick={reveal}
        className="animate-pill-in flex w-full items-center justify-between rounded-[12px] border border-brand-ring bg-brand-tint px-3.5 py-2.5 text-[13.5px] font-bold text-brand-ink transition-colors hover:bg-brand-tint-hover active:scale-[0.99]"
      >
        <span className="flex items-center gap-2.5">
          <span
            className="size-2 shrink-0 rounded-full bg-brand shadow-[0_0_0_3px_rgb(14_107_88/0.18)]"
            aria-hidden="true"
          />
          {authors.length > 0 && (
            <span className="flex items-center">
              {authors.map((author, index) => (
                <span
                  key={author.id}
                  className={
                    index === 0
                      ? 'flex rounded-[6px]'
                      : '-ml-1.5 flex rounded-[6px] ring-2 ring-brand-tint'
                  }
                >
                  <Avatar
                    seed={author.handle}
                    color={author.avatarColor}
                    avatarUrl={author.avatarUrl}
                    displayName={author.displayName}
                    size={20}
                  />
                </span>
              ))}
            </span>
          )}
          <span>{total === 1 ? '1 new post ready' : `${total} new posts ready`}</span>
        </span>
        <span className="rounded-[6px] border border-brand-ring bg-canvas px-2 py-0.5 font-mono text-[10.5px] font-semibold tracking-[0.04em] text-brand-ink">
          SHOW
        </span>
      </button>
    </div>
  );
}
