import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  GitFork,
  Globe,
  Scale,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { getRelatedCatalogRepositories, getRepositoryDetail } from '@/lib/repository-provider';
import { useAuth } from '@/contexts/AuthContext';
import { useRepoActions } from '@/hooks/useRepoActions';
import { useDwellTracker } from '@/hooks/useDwellTracker';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { RepoPreview } from '@/components/repo/RepoPreview';
import { ReadmeRenderer } from '@/components/repo/ReadmeRenderer';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import { cn } from '@/lib/cn';

export function RepoDetailPage() {
  const { owner = '', name = '' } = useParams<{ owner: string; name: string }>();
  const { user } = useAuth();
  useDocumentMeta(`${owner}/${name}`, `Inspect ${owner}/${name} on Committer`);
  const [copied, setCopied] = useState(false);

  const {
    starringIds,
    bookmarkingIds,
    scopePromptRepo,
    setScopePromptRepo,
    grantStarPermission,
    toggleBookmark,
    toggleGitHubStar,
    copyCloneCommand,
    trackInteraction,
  } = useRepoActions();

  const repoQuery = useQuery({
    queryKey: ['repo-detail', owner, name, user?.id ?? 'anon'],
    enabled: Boolean(owner && name),
    queryFn: ({ signal }) => getRepositoryDetail(owner, name, user?.id ?? null, signal),
  });

  const repo = repoQuery.data;
  useDwellTracker(repo ?? undefined, Boolean(repo));

  const relatedQuery = useQuery({
    queryKey: ['related-repos', repo?.id],
    enabled: Boolean(repo),
    queryFn: ({ signal }) => (repo ? getRelatedCatalogRepositories(repo, 4, signal) : Promise.resolve([])),
  });

  if (repoQuery.isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-8 space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!repo) {
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10">
        <EmptyState
          icon={<GitFork className="h-5 w-5" />}
          title="Repository not found"
          description={`We could not load ${owner}/${name} from GitHub. It may be private, deleted, or temporarily rate-limited.`}
          action={
            <>
              <Link to="/discover">
                <Button variant="primary">Back to Discover</Button>
              </Link>
              <Link to="/search">
                <Button variant="secondary">Search Repositories</Button>
              </Link>
            </>
          }
        />
      </div>
    );
  }

  const handleCopy = async () => {
    await copyCloneCommand(repo);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <Link
        to="/discover"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Discovery
      </Link>

      <Card className="overflow-hidden">
        <RepoPreview repo={repo} />

        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/u/${encodeURIComponent(repo.owner)}`} title={`View @${repo.owner}'s profile`}>
                  <img
                    src={repo.owner_avatar_url || `https://github.com/${repo.owner}.png?size=64`}
                    alt={repo.owner}
                    className="h-7 w-7 rounded-full border border-[var(--border-subtle)]"
                  />
                </Link>
                <h1 className="font-mono text-xl sm:text-2xl font-semibold tracking-editorial">
                  <Link
                    to={`/u/${encodeURIComponent(repo.owner)}`}
                    className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-normal"
                  >
                    {repo.owner}/
                  </Link>
                  {repo.name}
                </h1>
                {repo.primary_language && <Badge variant="accent">{repo.primary_language}</Badge>}
                {repo.moderation_status !== 'approved' && <Badge variant="warning">{repo.moderation_status}</Badge>}
              </div>
              <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-3xl">
                {repo.editorial_summary || repo.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant={repo.is_starred ? 'primary' : 'secondary'}
                loading={Boolean(starringIds[repo.id])}
                onClick={() => toggleGitHubStar(repo)}
              >
                <Star className={cn('h-4 w-4', repo.is_starred && 'fill-current')} />
                {repo.is_starred ? 'Starred' : 'Star'} ({formatCompactNumber(repo.star_count)})
              </Button>
              <Button
                variant={repo.is_bookmarked ? 'primary' : 'secondary'}
                loading={Boolean(bookmarkingIds[repo.id])}
                onClick={() => toggleBookmark(repo)}
              >
                <Bookmark className={cn('h-4 w-4', repo.is_bookmarked && 'fill-current')} />
                {repo.is_bookmarked ? 'In My Stack' : 'Save to Stack'}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-secondary)] pt-2 border-t border-[var(--border-subtle)] tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <GitFork className="h-3.5 w-3.5" />
              {formatCompactNumber(repo.fork_count)} forks
            </span>
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5" />
              {formatCompactNumber(repo.open_issues_count ?? 0)} open issues
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Scale className="h-3.5 w-3.5" />
              {repo.license_name || 'No license'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Quality score {repo.quality_score}/100
            </span>
            <span>Updated {formatRelativeAge(repo.last_commit_at)}</span>
            {repo.github_created_at && <span>Created {formatRelativeAge(repo.github_created_at)}</span>}
            <span>Branch: {repo.default_branch}</span>
          </div>

          {repo.topics && repo.topics.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {repo.topics.map((topic) => (
                <Link
                  key={topic}
                  to={`/search?topic=${encodeURIComponent(topic)}`}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  #{topic}
                </Link>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[#0b0b0e] p-3">
            <code className="font-mono text-xs text-zinc-200 truncate">
              git clone https://github.com/{repo.owner}/{repo.name}.git
            </code>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button size="sm" variant="secondary" onClick={handleCopy}>
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Clone'}
              </Button>
              {repo.website_url && (
                <a
                  href={repo.website_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackInteraction(repo, 'demo_open')}
                >
                  <Button size="sm" variant="primary">
                    <Globe className="h-3.5 w-3.5" />
                    Live Demo
                  </Button>
                </a>
              )}
              <a href={repo.github_url} target="_blank" rel="noopener noreferrer">
                <Button size="sm" variant="outline">
                  <ExternalLink className="h-3.5 w-3.5" />
                  GitHub
                </Button>
              </a>
            </div>
          </div>
        </div>
      </Card>

      <Card className="p-5 sm:p-8">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-5">README.md</h2>
        <ReadmeRenderer
          markdown={repo.readme_content}
          owner={repo.owner}
          name={repo.name}
          defaultBranch={repo.default_branch}
        />
      </Card>

      {relatedQuery.data && relatedQuery.data.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-base font-semibold tracking-editorial">Related Repositories</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {relatedQuery.data.map((rel) => (
              <Link key={rel.id} to={`/repo/${rel.owner}/${rel.name}`}>
                <Card className="p-4 hover:border-[var(--border-hover)] h-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold truncate">{rel.full_name}</span>
                    <Badge variant="neutral" className="font-mono tabular-nums">
                      ★ {formatCompactNumber(rel.star_count)}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] line-clamp-2">
                    {rel.editorial_summary || rel.description}
                  </p>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}

      <ScopeUpgradeModal
        repo={scopePromptRepo}
        onClose={() => setScopePromptRepo(null)}
        onAuthorize={grantStarPermission}
      />
    </div>
  );
}
