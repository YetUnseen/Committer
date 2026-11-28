import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History, RotateCcw, Search as SearchIcon, SlidersHorizontal, Trash2, User } from 'lucide-react';
import { ONBOARDING_CATEGORIES, PROGRAMMING_LANGUAGES } from '@/lib/constants';
import { searchCatalogRepositories } from '@/lib/repository-provider';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useRepoActions } from '@/hooks/useRepoActions';
import { useRecentSearches } from '@/hooks/useRecentSearches';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { Input, Select } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { RepoCardSkeleton } from '@/components/ui/Skeleton';
import { RepositoryCard } from '@/components/repo/RepositoryCard';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import { cn } from '@/lib/cn';
import type { Repository, SearchFacets, SearchFilters } from '@/types/domain';

const ReadmeDrawer = lazy(() =>
  import('@/components/repo/ReadmeDrawer').then((m) => ({ default: m.ReadmeDrawer })),
);

const DEFAULT_FILTERS: SearchFilters = {
  query: '',
  language: '',
  topic: '',
  owner: '',
  minStars: '',
  maxStars: '',
  submittedWithinDays: '',
  updatedWithinDays: '',
  hasDemo: false,
  activityLevel: '',
  sort: 'relevance',
};

export function SearchPage() {
  useDocumentMeta('Search', 'Search public GitHub repositories by owner, language, topic, activity, and stars.');
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { recentSearches, addRecentSearch, clearRecentSearches } = useRecentSearches();

  const [filters, setFilters] = useState<SearchFilters>(() => ({
    ...DEFAULT_FILTERS,
    query: searchParams.get('q') || '',
    language: searchParams.get('language') || '',
    topic: searchParams.get('topic') || '',
    owner: searchParams.get('owner') || '',
    minStars: searchParams.get('minStars') || '',
    maxStars: searchParams.get('maxStars') || '',
    submittedWithinDays: searchParams.get('submitted') || '',
    updatedWithinDays: searchParams.get('updated') || '',
    hasDemo: searchParams.get('demo') === '1',
    activityLevel: searchParams.get('activity') || '',
    sort: (searchParams.get('sort') as SearchFilters['sort']) || 'relevance',
  }));

  const [debouncedQuery, setDebouncedQuery] = useState(filters.query);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestionIdx, setSuggestionIdx] = useState(-1);
  const [drawerRepo, setDrawerRepo] = useState<Repository | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    const id = window.setTimeout(() => {
      const q = filters.query.trim();
      setDebouncedQuery(filters.query);
      if (q.length >= 2) addRecentSearch(q);
    }, 300);
    return () => window.clearTimeout(id);
  }, [addRecentSearch, filters.query]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set('q', debouncedQuery);
    if (filters.language) next.set('language', filters.language);
    if (filters.topic) next.set('topic', filters.topic);
    if (filters.owner) next.set('owner', filters.owner);
    if (filters.minStars) next.set('minStars', filters.minStars);
    if (filters.maxStars) next.set('maxStars', filters.maxStars);
    if (filters.submittedWithinDays) next.set('submitted', filters.submittedWithinDays);
    if (filters.updatedWithinDays) next.set('updated', filters.updatedWithinDays);
    if (filters.hasDemo) next.set('demo', '1');
    if (filters.activityLevel) next.set('activity', filters.activityLevel);
    if (filters.sort !== 'relevance') next.set('sort', filters.sort);
    setSearchParams(next, { replace: true });
  }, [debouncedQuery, filters, setSearchParams]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const facetsQuery = useQuery({
    queryKey: ['search-facets'],
    enabled: Boolean(supabase),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!supabase) return { languages: [], topics: [] } as SearchFacets;
      const { data } = await supabase.rpc('get_search_facets');
      return (data || { languages: [], topics: [] }) as SearchFacets;
    },
  });

  const searchQuery = useQuery({
    queryKey: [
      'search-results',
      debouncedQuery,
      filters.language,
      filters.topic,
      filters.owner,
      filters.minStars,
      filters.maxStars,
      filters.submittedWithinDays,
      filters.updatedWithinDays,
      filters.hasDemo,
      filters.activityLevel,
      filters.sort,
      user?.id ?? 'anon',
    ],
    queryFn: ({ signal }) =>
      searchCatalogRepositories({
        filters: {
          ...filters,
          query: debouncedQuery,
        },
        userId: user?.id ?? null,
        signal,
      }),
  });

  const results = searchQuery.data?.repos || [];
  const totalCount = searchQuery.data?.totalCount ?? results.length;

  const suggestions = useMemo(() => {
    const q = filters.query.trim().toLowerCase();
    const list: Array<{ id: string; label: string; kind: 'recent' | 'lang' | 'topic' | 'repo'; apply: () => void }> = [];

    if (!q) {
      for (const term of recentSearches.slice(0, 4)) {
        list.push({
          id: `rec-${term}`,
          label: term,
          kind: 'recent',
          apply: () => {
            setFilters((prev) => ({ ...prev, query: term }));
            setShowSuggestions(false);
          },
        });
      }
      const facetLangs = facetsQuery.data?.languages?.slice(0, 4).map((l) => l.name) || PROGRAMMING_LANGUAGES.slice(0, 4);
      for (const lang of facetLangs) {
        list.push({
          id: `lang-${lang}`,
          label: `Language: ${lang}`,
          kind: 'lang',
          apply: () => {
            setFilters((prev) => ({ ...prev, language: lang }));
            setShowSuggestions(false);
          },
        });
      }
      return list;
    }

    for (const r of results.slice(0, 3)) {
      list.push({
        id: `repo-${r.id}`,
        label: r.full_name,
        kind: 'repo',
        apply: () => navigate(`/repo/${r.owner}/${r.name}`),
      });
    }

    for (const lang of PROGRAMMING_LANGUAGES.filter((l) => l.toLowerCase().includes(q)).slice(0, 2)) {
      list.push({
        id: `lang-${lang}`,
        label: `Filter language: ${lang}`,
        kind: 'lang',
        apply: () => {
          setFilters((prev) => ({ ...prev, language: lang, query: '' }));
          setShowSuggestions(false);
        },
      });
    }

    const topicPool = facetsQuery.data?.topics?.map((t) => t.name) || [...ONBOARDING_CATEGORIES];
    for (const topic of topicPool.filter((t) => t.includes(q)).slice(0, 3)) {
      list.push({
        id: `topic-${topic}`,
        label: `Filter topic: #${topic}`,
        kind: 'topic',
        apply: () => {
          setFilters((prev) => ({ ...prev, topic, query: '' }));
          setShowSuggestions(false);
        },
      });
    }

    return list;
  }, [facetsQuery.data, filters.query, navigate, recentSearches, results]);

  const resetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setDebouncedQuery('');
  };

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8">
      <div className="border-b border-[var(--border-subtle)] pb-5">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Search Repositories</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Full-text search with instant suggestions, <code className="font-mono text-xs">@owner</code> filtering,
          activity windows, and star bounds.
        </p>

        {/* Search Input + Quick Controls */}
        <div className="mt-4 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1" ref={searchBoxRef}>
            <SearchIcon className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-3 pointer-events-none" />
            <Input
              value={filters.query}
              onFocus={() => setShowSuggestions(true)}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, query: e.target.value }));
                setShowSuggestions(true);
                setSuggestionIdx(-1);
              }}
              onKeyDown={(e) => {
                if (!showSuggestions || suggestions.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSuggestionIdx((prev) => (prev + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSuggestionIdx((prev) => (prev - 1 + suggestions.length) % suggestions.length);
                } else if (e.key === 'Enter' && suggestionIdx >= 0 && suggestions[suggestionIdx]) {
                  e.preventDefault();
                  suggestions[suggestionIdx].apply();
                } else if (e.key === 'Escape') {
                  setShowSuggestions(false);
                }
              }}
              placeholder="Search repositories, @owner, topics, or keywords..."
              className="pl-9"
              aria-label="Search repositories"
            />

            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 sm:min-w-[300px] top-11 z-30 rounded-xl border border-[var(--border-hover)] bg-[var(--bg-card)] shadow-2xl overflow-hidden">
                <div className="divide-y divide-[var(--border-subtle)]">
                  {suggestions.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        item.apply();
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors cursor-pointer',
                        idx === suggestionIdx
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]',
                      )}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        {item.kind === 'recent' && <History className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />}
                        {item.kind !== 'recent' && <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                        <span className="truncate font-medium text-[var(--text-primary)]">{item.label}</span>
                      </span>
                      <span className="shrink-0 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{item.kind}</span>
                    </button>
                  ))}
                </div>
                {recentSearches.length > 0 && (
                  <div className="flex items-center justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5">
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        clearRecentSearches();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Clear recent searches
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <Select
            value={filters.language}
            onChange={(e) => setFilters((prev) => ({ ...prev, language: e.target.value }))}
            aria-label="Filter by programming language"
          >
            <option value="">All languages</option>
            {PROGRAMMING_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </Select>

          <Select
            value={filters.sort}
            onChange={(e) => setFilters((prev) => ({ ...prev, sort: e.target.value as SearchFilters['sort'] }))}
            aria-label="Sort results"
          >
            <option value="relevance">Relevance</option>
            <option value="quality">Quality score</option>
            <option value="newest">Recently submitted</option>
            <option value="updated">Recently updated</option>
            <option value="stars">Most starred</option>
          </Select>

          <Button variant="secondary" onClick={() => setShowAdvanced((v) => !v)}>
            <SlidersHorizontal className="h-4 w-4" />
            Filters
          </Button>
        </div>

        {/* Advanced Filter Panel */}
        {showAdvanced && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Owner username</label>
              <div className="relative">
                <User className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-3 pointer-events-none" />
                <Input
                  value={filters.owner}
                  onChange={(e) => setFilters((prev) => ({ ...prev, owner: e.target.value }))}
                  placeholder="e.g. vercel"
                  className="pl-8"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Topic tag</label>
              <Input
                value={filters.topic}
                onChange={(e) => setFilters((prev) => ({ ...prev, topic: e.target.value }))}
                placeholder="e.g. cli, rust, ai"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Min stars</label>
                <Input
                  type="number"
                  min={0}
                  value={filters.minStars}
                  onChange={(e) => setFilters((prev) => ({ ...prev, minStars: e.target.value }))}
                  placeholder="0"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Max stars</label>
                <Input
                  type="number"
                  min={0}
                  value={filters.maxStars}
                  onChange={(e) => setFilters((prev) => ({ ...prev, maxStars: e.target.value }))}
                  placeholder="100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Submitted within</label>
              <Select
                className="w-full"
                value={filters.submittedWithinDays}
                onChange={(e) => setFilters((prev) => ({ ...prev, submittedWithinDays: e.target.value }))}
              >
                <option value="">Any time</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </Select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">Commit activity</label>
              <Select
                className="w-full"
                value={filters.activityLevel}
                onChange={(e) => setFilters((prev) => ({ ...prev, activityLevel: e.target.value }))}
              >
                <option value="">Any active repo</option>
                <option value="active_week">Active this week</option>
                <option value="active_month">Active this month</option>
                <option value="active_quarter">Active last 90 days</option>
              </Select>
            </div>

            <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
              <label className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={filters.hasDemo}
                  onChange={(e) => setFilters((prev) => ({ ...prev, hasDemo: e.target.checked }))}
                  className="rounded border-[var(--border-subtle)]"
                />
                Has live demo or project website
              </label>

              <Button size="sm" variant="ghost" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5" />
                Reset filters
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Results */}
      <div className="mt-6">
        {searchQuery.isLoading ? (
          <div className="grid gap-5 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <RepoCardSkeleton key={i} />
            ))}
          </div>
        ) : searchQuery.isError ? (
          <EmptyState
            icon={<SearchIcon className="h-5 w-5" />}
            title="Could not search GitHub repositories"
            description={searchQuery.error instanceof Error ? searchQuery.error.message : 'GitHub search temporarily unavailable.'}
            action={
              <Button variant="secondary" onClick={() => searchQuery.refetch()}>
                Retry Search
              </Button>
            }
          />
        ) : results.length === 0 ? (
          <EmptyState
            icon={<SearchIcon className="h-5 w-5" />}
            title="No matching repositories found"
            description="Try broadening your keywords, clearing star bounds, or switching programming languages."
            action={
              <Button variant="secondary" onClick={resetFilters}>
                Clear all filters
              </Button>
            }
          />
        ) : (
          <>
            <p className="mb-4 text-xs font-medium text-[var(--text-muted)] tabular-nums">
              Showing {results.length} of {totalCount} matching {totalCount === 1 ? 'repository' : 'repositories'}
            </p>
            <div className="grid gap-5 md:grid-cols-2">
              {results.map((repo) => (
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
