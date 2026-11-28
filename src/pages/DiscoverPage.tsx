import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Compass,
  Flame,
  LayoutGrid,
  LayoutList,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  ANON_UPDATED_EVENT,
  getAnonymousPreferredTechnologies,
  recordAnonymousImpressions,
  setAnonymousPreferredTechnologies,
} from '@/lib/anonymous-telemetry';
import { getDiscoveryFeedPage } from '@/lib/repository-provider';
import { supabase } from '@/lib/supabase';
import { ONBOARDING_CATEGORIES, PROGRAMMING_LANGUAGES } from '@/lib/constants';
import { useAuth } from '@/contexts/AuthContext';
import { useRepoActions } from '@/hooks/useRepoActions';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { RepositoryCard } from '@/components/repo/RepositoryCard';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import { RepoCardSkeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import type { FeedTab, FeedViewMode, Repository } from '@/types/domain';

const ReadmeDrawer = lazy(() =>
  import('@/components/repo/ReadmeDrawer').then((m) => ({ default: m.ReadmeDrawer })),
);

const PAGE_SIZE = 12;

const TABS: Array<{ id: FeedTab; label: string; description: string; icon: typeof Sparkles }> = [
  { id: 'for_you', label: 'For You', description: 'Adaptive recommendations with affinity signals & 20% fresh discovery', icon: Sparkles },
  { id: 'fresh', label: 'Fresh', description: 'Active independent GitHub repositories under 100 stars', icon: Compass },
  { id: 'trending', label: 'Trending', description: 'Recent releases rapidly gaining developer traction on GitHub', icon: Flame },
];

export function DiscoverPage() {
  useDocumentMeta('Discover', 'Public open source GitHub repository discovery feed.');
  const { user, profile, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab');
  const activeTab: FeedTab = rawTab === 'fresh' || rawTab === 'trending' ? rawTab : 'for_you';
  const [selectedLanguage, setSelectedLanguage] = useState<string>('');
  const [showPersonalize, setShowPersonalize] = useState(false);
  const [preferredTech, setPreferredTech] = useState<string[]>(() =>
    profile?.preferred_technologies?.length ? profile.preferred_technologies : getAnonymousPreferredTechnologies(),
  );

  const [mode, setMode] = useState<FeedViewMode>(() => {
    const saved = window.localStorage.getItem('committer_view_mode');
    return saved === 'compact' ? 'compact' : 'editorial';
  });
  const [drawerRepo, setDrawerRepo] = useState<Repository | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const recordedImpressionsRef = useRef<Set<string>>(new Set());

  const {
    starringIds,
    bookmarkingIds,
    scopePromptRepo,
    setScopePromptRepo,
    grantStarPermission,
    toggleBookmark,
    toggleGitHubStar,
    copyCloneCommand,
    hideRepository,
    trackInteraction,
  } = useRepoActions();

  useEffect(() => {
    if (profile?.preferred_technologies && profile.preferred_technologies.length > 0) {
      setPreferredTech(profile.preferred_technologies);
    }
  }, [profile?.preferred_technologies]);

  useEffect(() => {
    const syncAnon = () => {
      if (!user) {
        setPreferredTech(getAnonymousPreferredTechnologies());
      }
    };
    window.addEventListener(ANON_UPDATED_EVENT, syncAnon);
    return () => window.removeEventListener(ANON_UPDATED_EVENT, syncAnon);
  }, [user]);

  const setTab = (tab: FeedTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const setViewMode = (next: FeedViewMode) => {
    setMode(next);
    window.localStorage.setItem('committer_view_mode', next);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.key === '1') setViewMode('editorial');
      if (e.key === '2') setViewMode('compact');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleInterestTag = async (tag: string) => {
    const next = preferredTech.includes(tag)
      ? preferredTech.filter((t) => t !== tag)
      : [...preferredTech, tag];
    setPreferredTech(next);
    setAnonymousPreferredTechnologies(next);

    if (user && supabase) {
      try {
        await supabase.rpc('save_user_interests', {
          p_technologies: next,
          p_mark_onboarding_complete: true,
        });
        await refreshProfile();
      } catch {
        // Non-blocking sync
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['feed', 'for_you'] });
  };

  const feedQuery = useInfiniteQuery({
    queryKey: ['feed', activeTab, selectedLanguage, user?.id ?? 'anon', preferredTech.join(',')],
    initialPageParam: { pageNumber: 1, offset: 0, excludeIds: [] as string[] },
    queryFn: ({ pageParam, signal }) =>
      getDiscoveryFeedPage({
        tab: activeTab,
        language: selectedLanguage,
        pageNumber: pageParam.pageNumber,
        offset: pageParam.offset,
        excludeIds: pageParam.excludeIds,
        userId: user?.id ?? null,
        limit: PAGE_SIZE,
        signal,
      }),
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage || lastPage.length < 6 || allPages.length >= 6) return undefined;
      const seenIds = allPages.flatMap((page) => page.map((r) => r.id));
      return {
        pageNumber: allPages.length + 1,
        offset: allPages.length * PAGE_SIZE,
        excludeIds: seenIds,
      };
    },
  });

  const repositories = useMemo(() => {
    const seen = new Set<string>();
    const merged: Repository[] = [];
    for (const page of feedQuery.data?.pages || []) {
      for (const repo of page) {
        if (!seen.has(repo.id)) {
          seen.add(repo.id);
          merged.push(repo);
        }
      }
    }
    return merged;
  }, [feedQuery.data]);

  // Record impressions locally for anonymous personalization & remotely when signed in
  useEffect(() => {
    if (repositories.length === 0) return;
    const unseen = repositories
      .map((r) => r.id)
      .filter((id) => !recordedImpressionsRef.current.has(id))
      .slice(0, 12);

    if (unseen.length === 0) return;
    unseen.forEach((id) => recordedImpressionsRef.current.add(id));
    recordAnonymousImpressions(unseen);

    const uuidIds = unseen.filter((id) => !id.startsWith('gh-'));
    if (supabase && user && uuidIds.length > 0) {
      supabase.rpc('record_feed_impressions', { p_repository_ids: uuidIds }).then(() => undefined);
    }
  }, [repositories, user]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !feedQuery.hasNextPage || feedQuery.isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          feedQuery.fetchNextPage();
        }
      },
      { rootMargin: '320px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [feedQuery]);

  const handleOpenReadme = (repo: Repository) => {
    setDrawerRepo(repo);
    trackInteraction(repo, 'readme_open');
  };

  const activeTabMeta = TABS.find((t) => t.id === activeTab)!;

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8">
      {/* Editorial Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[var(--border-subtle)] pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Discover</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">{activeTabMeta.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Button
            size="sm"
            variant={showPersonalize ? 'primary' : 'outline'}
            onClick={() => setShowPersonalize((v) => !v)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Personalize{preferredTech.length > 0 ? ` (${preferredTech.length})` : ''}
          </Button>

          {/* Editorial vs Compact Switcher */}
          <div
            className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-1"
            role="group"
            aria-label="Presentation mode"
          >
            <button
              type="button"
              onClick={() => setViewMode('editorial')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                mode === 'editorial'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Editorial
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compact')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                mode === 'compact'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
              )}
            >
              <LayoutList className="h-3.5 w-3.5" />
              Compact
            </button>
          </div>
        </div>
      </div>

      {/* Inline No-Login Personalization Strip */}
      {showPersonalize && (
        <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Tune Your Discovery Stack (No account required)
              </p>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Select languages or ecosystems to boost matching repositories in For You.
              </p>
            </div>
            {preferredTech.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setPreferredTech([]);
                  setAnonymousPreferredTechnologies([]);
                }}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ONBOARDING_CATEGORIES.map((cat) => {
              const active = preferredTech.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleInterestTag(cat)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                  )}
                >
                  {active && <Check className="h-3 w-3" />}
                  {cat}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Primary Feed Tabs */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Discovery Feed Tabs">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </div>

        {/* Language Quick Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-full">
          <button
            type="button"
            onClick={() => setSelectedLanguage('')}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              selectedLanguage === ''
                ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            All stacks
          </button>
          {PROGRAMMING_LANGUAGES.slice(0, 6).map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setSelectedLanguage((prev) => (prev === lang ? '' : lang))}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                selectedLanguage === lang
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]',
              )}
            >
              {lang}
            </button>
          ))}
        </div>
      </div>

      {/* Feed Content */}
      <div className="mt-6">
        {feedQuery.isLoading ? (
          <div className={cn('grid gap-5', mode === 'editorial' ? 'md:grid-cols-2' : 'grid-cols-1')}>
            {Array.from({ length: 4 }).map((_, i) => (
              <RepoCardSkeleton key={i} />
            ))}
          </div>
        ) : feedQuery.isError ? (
          <EmptyState
            icon={<RefreshCw className="h-5 w-5" />}
            title="Could not load discovery feed"
            description={feedQuery.error instanceof Error ? feedQuery.error.message : 'GitHub API or network error.'}
            action={
              <Button variant="primary" onClick={() => feedQuery.refetch()}>
                Retry
              </Button>
            }
          />
        ) : repositories.length === 0 ? (
          <EmptyState
            icon={<Compass className="h-5 w-5" />}
            title={
              selectedLanguage
                ? `No ${selectedLanguage} repositories found in ${activeTabMeta.label}`
                : 'No repositories found for this filter'
            }
            description="Try switching tabs or clearing your language filter to explore live public GitHub repositories."
            action={
              selectedLanguage ? (
                <Button variant="secondary" onClick={() => setSelectedLanguage('')}>
                  Clear {selectedLanguage} filter
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => feedQuery.refetch()}>
                  Refresh Feed
                </Button>
              )
            }
          />
        ) : (
          <>
            {mode === 'compact' ? (
              <div className="rounded-xl border border-[var(--border-subtle)] overflow-hidden divide-y divide-[var(--border-subtle)]">
                {repositories.map((repo, idx) => (
                  <RepositoryCard
                    key={repo.id}
                    repo={repo}
                    mode="compact"
                    trackDwell={idx < 4}
                    onOpenReadme={handleOpenReadme}
                    onToggleBookmark={toggleBookmark}
                    onToggleStar={toggleGitHubStar}
                    onCopyClone={copyCloneCommand}
                    onHide={(r) => hideRepository(r, 'not_interested')}
                    onOpenDemo={(r) => trackInteraction(r, 'demo_open')}
                    starring={Boolean(starringIds[repo.id])}
                    bookmarking={Boolean(bookmarkingIds[repo.id])}
                  />
                ))}
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2">
                {repositories.map((repo, idx) => (
                  <RepositoryCard
                    key={repo.id}
                    repo={repo}
                    mode="editorial"
                    trackDwell={idx < 4}
                    onOpenReadme={handleOpenReadme}
                    onToggleBookmark={toggleBookmark}
                    onToggleStar={toggleGitHubStar}
                    onCopyClone={copyCloneCommand}
                    onHide={(r) => hideRepository(r, 'not_interested')}
                    onOpenDemo={(r) => trackInteraction(r, 'demo_open')}
                    starring={Boolean(starringIds[repo.id])}
                    bookmarking={Boolean(bookmarkingIds[repo.id])}
                  />
                ))}
              </div>
            )}

            <div ref={loadMoreRef} className="mt-8 flex justify-center">
              {feedQuery.hasNextPage && (
                <Button
                  variant="secondary"
                  loading={feedQuery.isFetchingNextPage}
                  onClick={() => feedQuery.fetchNextPage()}
                >
                  Load more repositories
                </Button>
              )}
            </div>
          </>
        )}
      </div>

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
