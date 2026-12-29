import type { Post, User } from '../../shared/types';
import { Avatar } from './Avatar';

export interface NewPostsPillProps {
  posts?: Post[];
  onReveal?: () => void;
  /** Count-only form used while the new posts are still buffered in the feed. */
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
    <div className="pointer-events-none sticky top-[53px] z-20 flex h-0 justify-center">
      <button
        type="button"
        onClick={reveal}
        className="pointer-events-auto flex h-8 translate-y-[11px] animate-pill-in items-center gap-2 rounded-pill bg-brand-solid pr-4 pl-1.5 text-sm font-semibold text-white shadow-pill transition-colors hover:bg-brand-solid-hover active:scale-[0.97]"
      >
        {authors.length > 0 && (
          <span className="flex items-center">
            {authors.map((author, index) => (
              <span
                key={author.id}
                className={
                  index === 0
                    ? 'flex rounded-full'
                    : '-ml-1.5 flex rounded-full ring-2 ring-brand-solid'
                }
              >
                <Avatar seed={author.handle} color={author.avatarColor} avatarUrl={author.avatarUrl} displayName={author.displayName} size={22} />
              </span>
            ))}
          </span>
        )}
        <span>{total === 1 ? 'Show 1 new post' : `Show ${total} new posts`}</span>
      </button>
    </div>
  );
}
