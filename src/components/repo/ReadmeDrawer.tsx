import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, ExternalLink, GitFork, Loader2, Star, X } from 'lucide-react';
import { getRepositoryReadme } from '@/lib/repository-provider';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ReadmeRenderer } from './ReadmeRenderer';
import { formatCompactNumber } from '@/lib/constants';
import type { Repository } from '@/types/domain';

interface ReadmeDrawerProps {
  repo: Repository | null;
  onClose: () => void;
  onToggleStar: (repo: Repository) => void;
  onToggleBookmark: (repo: Repository) => void;
  onCopyClone?: (repo: Repository) => void;
  starring?: boolean;
  bookmarking?: boolean;
}

export function ReadmeDrawer({
  repo,
  onClose,
  onToggleStar,
  onToggleBookmark,
  onCopyClone,
  starring,
  bookmarking,
}: ReadmeDrawerProps) {
  const [copied, setCopied] = useState(false);

  const readmeQuery = useQuery({
    queryKey: ['repo-readme', repo?.id],
    enabled: Boolean(repo && !repo.readme_content),
    staleTime: 10 * 60 * 1000,
    queryFn: async ({ signal }) => {
      if (!repo) return null;
      return getRepositoryReadme(repo, signal);
    },
  });

  useEffect(() => {
    if (!repo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [repo, onClose]);

  if (!repo) return null;

  const markdown = repo.readme_content ?? readmeQuery.data ?? null;

  const handleCopy = async () => {
    if (onCopyClone) {
      await onCopyClone(repo);
    } else {
      await navigator.clipboard.writeText(`git clone https://github.com/${repo.owner}/${repo.name}.git`);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`${repo.full_name} README`}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full md:max-w-2xl lg:max-w-3xl flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-primary)] shadow-2xl animate-drawer-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 sm:px-6 py-3.5 pt-safe">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-sm font-semibold text-[var(--text-primary)]">
                {repo.full_name}
              </span>
              {repo.primary_language && <Badge variant="neutral">{repo.primary_language}</Badge>}
            </div>
            <div className="mt-1 flex items-center gap-3 text-xs text-[var(--text-secondary)] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Star className="h-3.5 w-3.5 text-amber-400" />
                {formatCompactNumber(repo.star_count)}
              </span>
              <span className="inline-flex items-center gap-1">
                <GitFork className="h-3.5 w-3.5" />
                {formatCompactNumber(repo.fork_count)}
              </span>
              <span>Branch: {repo.default_branch}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleCopy}
              aria-label="Copy clone command"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Copied' : 'Clone'}</span>
            </Button>
            <Button
              size="sm"
              variant={repo.is_starred ? 'primary' : 'secondary'}
              loading={starring}
              onClick={() => onToggleStar(repo)}
            >
              <Star className={repo.is_starred ? 'h-3.5 w-3.5 fill-current' : 'h-3.5 w-3.5'} />
              <span className="hidden sm:inline">{repo.is_starred ? 'Starred' : 'Star'}</span>
            </Button>
            <Button
              size="sm"
              variant={repo.is_bookmarked ? 'primary' : 'secondary'}
              loading={bookmarking}
              onClick={() => onToggleBookmark(repo)}
            >
              {repo.is_bookmarked ? 'In Stack' : 'Save'}
            </Button>
            <a
              href={repo.github_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              aria-label="Open on GitHub"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close README">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 pb-safe">
          {readmeQuery.isLoading && !markdown ? (
            <div className="flex items-center justify-center py-16 gap-2 text-sm text-[var(--text-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              Loading README documentation...
            </div>
          ) : (
            <ReadmeRenderer
              markdown={markdown}
              owner={repo.owner}
              name={repo.name}
              defaultBranch={repo.default_branch}
            />
          )}
        </div>
      </div>
    </div>
  );
}
