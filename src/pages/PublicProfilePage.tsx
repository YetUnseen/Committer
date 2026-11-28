import { Suspense, lazy, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  Calendar,
  ExternalLink,
  FolderGit2,
  Globe,
  MapPin,
  Users,
} from 'lucide-react';
import { getPublicCreatorData } from '@/lib/repository-provider';
import { useRepoActions } from '@/hooks/useRepoActions';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { RepoCardSkeleton, Skeleton } from '@/components/ui/Skeleton';
import { RepositoryCard } from '@/components/repo/RepositoryCard';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import type { Repository } from '@/types/domain';

const ReadmeDrawer = lazy(() =>
  import('@/components/repo/ReadmeDrawer').then((m) => ({ default: m.ReadmeDrawer })),
);

export function PublicProfilePage() {
  const { username = '' } = useParams<{ username: string }>();
  useDocumentMeta(`@${username}`, `Public repositories and open source work by @${username}`);
  const [drawerRepo, setDrawerRepo] = useState<Repository | null>(null);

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

  const profileQuery = useQuery({
    queryKey: ['public-profile', username],
    enabled: Boolean(username),
    queryFn: ({ signal }) => getPublicCreatorData(username, signal),
  });

  if (profileQuery.isLoading) {
    return (
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-8 space-y-5">
        <Skeleton className="h-32 w-full" />
        <div className="grid gap-5 md:grid-cols-2">
          <RepoCardSkeleton />
          <RepoCardSkeleton />
        </div>
      </div>
    );
  }

  const data = profileQuery.data;
  if (!data) {
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10">
        <EmptyState
          icon={<FolderGit2 className="h-5 w-5" />}
          title="Developer profile not found"
          description={`We could not load public GitHub profile data for @${username}.`}
          action={
            <Link to="/discover">
              <Button variant="primary">Back to Discover</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const { profile, repositories } = data;

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <Link
        to="/discover"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Discovery
      </Link>

      <Card className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <img
            src={profile.avatar_url}
            alt={profile.username}
            className="h-16 w-16 rounded-full border border-[var(--border-subtle)] shrink-0"
          />
          <div className="space-y-1.5">
            <div>
              <h1 className="text-xl font-semibold tracking-editorial">
                {profile.display_name || profile.username}
              </h1>
              <p className="font-mono text-xs text-[var(--text-muted)]">@{profile.username}</p>
            </div>
            {profile.bio && <p className="text-sm text-[var(--text-secondary)] max-w-2xl">{profile.bio}</p>}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-[var(--text-muted)] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <FolderGit2 className="h-3.5 w-3.5" />
                {formatCompactNumber(profile.public_repos_count)} public repos
              </span>
              {profile.followers_count > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3.5 w-3.5" />
                  {formatCompactNumber(profile.followers_count)} followers
                </span>
              )}
              {profile.company && (
                <span className="inline-flex items-center gap-1">
                  <Building2 className="h-3.5 w-3.5" />
                  {profile.company}
                </span>
              )}
              {profile.location && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {profile.location}
                </span>
              )}
              {profile.created_at && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3.5 w-3.5" />
                  GitHub since {formatRelativeAge(profile.created_at)}
                </span>
              )}
            </div>

            {profile.preferred_technologies && profile.preferred_technologies.length > 0 && (
              <div className="pt-2 flex flex-wrap gap-1.5">
                {profile.preferred_technologies.map((tech) => (
                  <Badge key={tech} variant="accent" className="capitalize">
                    {tech}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          {profile.blog && (
            <a href={profile.blog} target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="secondary">
                <Globe className="h-3.5 w-3.5" />
                Website
              </Button>
            </a>
          )}
          <a href={profile.github_url} target="_blank" rel="noopener noreferrer">
            <Button size="sm" variant="outline">
              <ExternalLink className="h-3.5 w-3.5" />
              GitHub Profile
            </Button>
          </a>
        </div>
      </Card>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-editorial">
            Public Repositories ({repositories.length})
          </h2>
          <Link
            to={`/search?owner=${encodeURIComponent(profile.username)}`}
            className="text-xs font-medium text-[var(--accent)] hover:underline"
          >
            Filter in Search →
          </Link>
        </div>

        {repositories.length === 0 ? (
          <EmptyState
            icon={<FolderGit2 className="h-5 w-5" />}
            title="No public repositories found"
            description={`@${profile.username} currently has no public non-archived repositories available to display.`}
          />
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {repositories.map((repo) => (
              <RepositoryCard
                key={repo.id}
                repo={repo}
                mode="editorial"
                onOpenReadme={(r) => {
                  setDrawerRepo(r);
                  trackInteraction(r, 'readme_open');
                }}
                onToggleBookmark={toggleBookmark}
                onToggleStar={toggleGitHubStar}
                onCopyClone={copyCloneCommand}
                onOpenDemo={(r) => trackInteraction(r, 'demo_open')}
                starring={Boolean(starringIds[repo.id])}
                bookmarking={Boolean(bookmarkingIds[repo.id])}
              />
            ))}
          </div>
        )}
      </section>

      {drawerRepo && (
        <Suspense fallback={null}>
          <ReadmeDrawer
            repo={drawerRepo}
            onClose={() => setDrawerRepo(null)}
            onToggleStar={toggleGitHubStar}
            onToggleBookmark={toggleBookmark}
            onCopyClone={copyCloneCommand}
            starring={Boolean(starringIds[drawerRepo.id])}
            bookmarking={Boolean(bookmarkingIds[drawerRepo.id])}
          />
        </Suspense>
      )}

      <ScopeUpgradeModal
        repo={scopePromptRepo}
        onClose={() => setScopePromptRepo(null)}
        onAuthorize={grantStarPermission}
      />
    </div>
  );
}
