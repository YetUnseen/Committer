import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  EyeOff,
  Globe,
  Star,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { RepoPreview } from './RepoPreview';
import { LANGUAGE_COLORS, formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import { getRepositoryReadme } from '@/lib/repository-provider';
import { useDwellTracker } from '@/hooks/useDwellTracker';
import { cn } from '@/lib/cn';
import type { FeedViewMode, Repository } from '@/types/domain';

interface RepositoryCardProps {
  repo: Repository;
  mode?: FeedViewMode;
  trackDwell?: boolean;
  onOpenReadme: (repo: Repository) => void;
  onToggleBookmark: (repo: Repository) => void;
  onToggleStar: (repo: Repository) => void;
  onCopyClone: (repo: Repository) => void;
  onHide?: (repo: Repository) => void;
  onOpenDemo?: (repo: Repository) => void;
  starring?: boolean;
  bookmarking?: boolean;
}

export function RepositoryCard({
  repo,
  mode = 'editorial',
  trackDwell = false,
  onOpenReadme,
  onToggleBookmark,
  onToggleStar,
  onCopyClone,
  onHide,
  onOpenDemo,
  starring = false,
  bookmarking = false,
}: RepositoryCardProps) {
  const [copied, setCopied] = useState(false);
  const queryClient = useQueryClient();
  useDwellTracker(repo, trackDwell);

  const handleCopy = async () => {
    await onCopyClone(repo);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const prefetchReadme = () => {
    if (repo.readme_content) return;
    queryClient.prefetchQuery({
      queryKey: ['repo-readme', repo.id],
      staleTime: 10 * 60 * 1000,
      queryFn: () => getRepositoryReadme(repo),
    });
  };

  const langColor = repo.primary_language ? LANGUAGE_COLORS[repo.primary_language] || '#71717a' : null;
  const displaySummary = repo.editorial_summary || repo.description || 'Open source repository on GitHub.';

  // Compact High-Density Developer List Row
  if (mode === 'compact') {
    return (
      <article
        onMouseEnter={prefetchReadme}
        className="feed-card-virtual group flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-card)]/60 hover:bg-[var(--bg-card)] transition-colors"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/u/${encodeURIComponent(repo.owner)}`} className="shrink-0" title={`View @${repo.owner}`}>
              <img
                src={repo.owner_avatar_url || `https://github.com/${repo.owner}.png?size=48`}
                alt={repo.owner}
                className="h-5 w-5 rounded-full border border-[var(--border-subtle)]"
                loading="lazy"
              />
            </Link>
            <Link
              to={`/repo/${repo.owner}/${repo.name}`}
              className="font-mono text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors truncate"
            >
              {repo.owner}/{repo.name}
            </Link>

            {repo.primary_language && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: langColor || '#71717a' }} />
                {repo.primary_language}
              </span>
            )}

            <span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
              <Star className="h-3 w-3 text-amber-400" />
              {formatCompactNumber(repo.star_count)}
            </span>

            {repo.feed_reason && (
              <span className="hidden lg:inline-block text-[11px] text-[var(--text-muted)]">
                · {repo.feed_reason}
              </span>
            )}
          </div>

          <p className="text-xs sm:text-sm text-[var(--text-secondary)] line-clamp-1">{displaySummary}</p>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <span>{formatRelativeAge(repo.submitted_at)}</span>
            {(repo.topics || []).slice(0, 3).map((topic) => (
              <Link
                key={topic}
                to={`/search?topic=${encodeURIComponent(topic)}`}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                #{topic}
              </Link>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant={repo.is_starred ? 'primary' : 'secondary'}
            loading={starring}
            onClick={() => onToggleStar(repo)}
            aria-label={repo.is_starred ? `Unstar ${repo.full_name}` : `Star ${repo.full_name}`}
          >
            <Star className={cn('h-3.5 w-3.5', repo.is_starred && 'fill-current')} />
            <span>{repo.is_starred ? 'Starred' : 'Star'}</span>
          </Button>

          <Button
            size="sm"
            variant={repo.is_bookmarked ? 'primary' : 'secondary'}
            loading={bookmarking}
            onClick={() => onToggleBookmark(repo)}
            aria-label={repo.is_bookmarked ? `Remove ${repo.full_name} from stack` : `Save ${repo.full_name} to stack`}
          >
            <Bookmark className={cn('h-3.5 w-3.5', repo.is_bookmarked && 'fill-current')} />
          </Button>

          <Button size="sm" variant="outline" onClick={() => onOpenReadme(repo)}>
            README
          </Button>

          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={handleCopy} aria-label="Copy clone command">
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </Button>

          {onHide && (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => onHide(repo)}
              aria-label={`Hide ${repo.full_name}`}
            >
              <EyeOff className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </article>
    );
  }

  // Editorial Mode: Refined typography-driven repository presentation
  return (
    <article
      onMouseEnter={prefetchReadme}
      className="feed-card-virtual group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] overflow-hidden transition-colors duration-150 hover:border-[var(--border-hover)]"
    >
      <RepoPreview repo={repo} />

      <div className="p-5 sm:p-6">
        {/* Identity & Metrics Row */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <Link to={`/u/${encodeURIComponent(repo.owner)}`} className="shrink-0" title={`View @${repo.owner}`}>
              <img
                src={repo.owner_avatar_url || `https://github.com/${repo.owner}.png?size=64`}
                alt={repo.owner}
                className="h-7 w-7 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                loading="lazy"
              />
            </Link>
            <div className="min-w-0">
              <div className="font-mono text-[15px] sm:text-base font-semibold tracking-tight truncate">
                <Link
                  to={`/u/${encodeURIComponent(repo.owner)}`}
                  className="text-[var(--text-secondary)] font-normal hover:text-[var(--text-primary)] transition-colors"
                >
                  {repo.owner}/
                </Link>
                <Link
                  to={`/repo/${repo.owner}/${repo.name}`}
                  className="text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
                >
                  {repo.name}
                </Link>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[var(--text-muted)]">
                <span>{formatRelativeAge(repo.submitted_at)}</span>
                {repo.feed_reason && (
                  <>
                    <span>·</span>
                    <span className="text-[var(--text-secondary)] truncate">{repo.feed_reason}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-0.5 font-mono text-xs font-medium text-[var(--text-primary)]">
              <Star className="h-3 w-3 text-amber-400" />
              {formatCompactNumber(repo.star_count)}
            </span>
            {typeof repo.star_growth_7d === 'number' && repo.star_growth_7d > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-400">
                <TrendingUp className="h-3 w-3" />+{formatCompactNumber(repo.star_growth_7d)}
              </span>
            )}
            {repo.website_url && (
              <a
                href={repo.website_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onOpenDemo?.(repo)}
                className="inline-flex items-center gap-1 rounded-md border border-blue-500/25 bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent)] hover:opacity-90"
              >
                <Globe className="h-3 w-3" />
                Live
              </a>
            )}
          </div>
        </div>

        {/* Summary */}
        <p className="mt-3.5 text-sm text-[var(--text-secondary)] leading-relaxed line-clamp-2">{displaySummary}</p>

        {/* Feature highlights */}
        {repo.feature_highlights && repo.feature_highlights.length > 0 && (
          <ul className="mt-3 space-y-1">
            {repo.feature_highlights.slice(0, 3).map((feat, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                <span className="mt-1.5 h-1 w-1 rounded-full bg-[var(--accent)] shrink-0" />
                <span className="line-clamp-1">{feat}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Language & Topics */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {repo.primary_language && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: langColor || '#71717a' }} />
              {repo.primary_language}
            </span>
          )}
          {(repo.topics || []).slice(0, 4).map((topic) => (
            <Link
              key={topic}
              to={`/search?topic=${encodeURIComponent(topic)}`}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-hover)] transition-colors"
            >
              #{topic}
            </Link>
          ))}
        </div>

        {/* Action Footer */}
        <div className="mt-4 pt-3.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={repo.is_starred ? 'primary' : 'secondary'}
              loading={starring}
              onClick={() => onToggleStar(repo)}
              aria-label={repo.is_starred ? `Unstar ${repo.full_name} on GitHub` : `Star ${repo.full_name} on GitHub`}
            >
              <Star className={cn('h-3.5 w-3.5', repo.is_starred && 'fill-current')} />
              <span>{repo.is_starred ? 'Starred' : 'Star'}</span>
            </Button>

            <Button
              size="sm"
              variant={repo.is_bookmarked ? 'primary' : 'secondary'}
              loading={bookmarking}
              onClick={() => onToggleBookmark(repo)}
              aria-label={repo.is_bookmarked ? `Remove ${repo.full_name} from stack` : `Save ${repo.full_name} to stack`}
            >
              <Bookmark className={cn('h-3.5 w-3.5', repo.is_bookmarked && 'fill-current')} />
              <span>{repo.is_bookmarked ? 'Saved' : 'Stack'}</span>
            </Button>

            <Button size="sm" variant="outline" onClick={() => onOpenReadme(repo)}>
              <BookOpen className="h-3.5 w-3.5" />
              <span>README</span>
            </Button>
          </div>

          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={handleCopy}
              title={`git clone https://github.com/${repo.owner}/${repo.name}.git`}
              aria-label="Copy clone command"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{copied ? 'Copied' : 'Clone'}</span>
            </Button>

            <a
              href={repo.github_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors"
              aria-label={`Open ${repo.full_name} on GitHub`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">GitHub</span>
            </a>

            {onHide && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8"
                onClick={() => onHide(repo)}
                title="Not interested"
                aria-label={`Hide ${repo.full_name}`}
              >
                <EyeOff className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
