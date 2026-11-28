import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bookmark,
  Compass,
  GitBranch,
  Github,
  Layers,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { RepoCardSkeleton } from '@/components/ui/Skeleton';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { useAuth } from '@/contexts/AuthContext';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { getDiscoveryFeedPage } from '@/lib/repository-provider';
import { PROGRAMMING_LANGUAGES, formatCompactNumber } from '@/lib/constants';

export function LandingPage() {
  useDocumentMeta('Committer — Public GitHub Discovery for Developers');
  const { user } = useAuth();
  const navigate = useNavigate();
  const [connectOpen, setConnectOpen] = useState(false);

  const featuredQuery = useQuery({
    queryKey: ['landing-featured'],
    queryFn: ({ signal }) =>
      getDiscoveryFeedPage({
        tab: 'for_you',
        language: '',
        pageNumber: 1,
        offset: 0,
        excludeIds: [],
        userId: user?.id ?? null,
        limit: 6,
        signal,
      }),
  });

  const featuredRepos = (featuredQuery.data || []).slice(0, 6);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Top Header */}
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/85 backdrop-blur-md sticky top-0 z-30">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
              <Terminal className="h-3.5 w-3.5" />
            </span>
            <span className="text-[15px] tracking-editorial">committer</span>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3">
            <Link
              to="/discover"
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Discover
            </Link>
            <Link
              to="/search"
              className="hidden sm:inline-flex rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Search
            </Link>
            <Link
              to="/stack"
              className="hidden sm:inline-flex rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              My Stack
            </Link>
            {user ? (
              <Button variant="primary" size="sm" onClick={() => navigate('/discover')}>
                Open Feed
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setConnectOpen(true)}>
                  <Github className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Connect GitHub</span>
                </Button>
                <Button variant="primary" size="sm" onClick={() => navigate('/discover')}>
                  Explore Feed
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </nav>
        </div>
      </header>

      {/* Hero Section leading directly into public discovery */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-12 pb-12 sm:pt-18 sm:pb-16">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] mb-5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Public GitHub Discovery · No Account Required
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-editorial text-[var(--text-primary)] leading-[1.1]">
            Discover remarkable GitHub repositories without digging through noise.
          </h1>
          <p className="mt-5 text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-2xl">
            Browse live public projects, filter by language or traction, read full README documentation inline,
            and curate your own developer toolbox—with zero login wall.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button variant="primary" size="lg" onClick={() => navigate('/discover')}>
              <Compass className="h-4 w-4" />
              Explore Live Feed
            </Button>
            <Button variant="secondary" size="lg" onClick={() => navigate('/search')}>
              <Search className="h-4 w-4" />
              Search GitHub
            </Button>
            <Button variant="outline" size="lg" onClick={() => navigate('/stack')}>
              <Bookmark className="h-4 w-4" />
              Open My Stack
            </Button>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-[var(--text-muted)] mr-1">Jump to stack:</span>
            {PROGRAMMING_LANGUAGES.slice(0, 6).map((lang) => (
              <Link
                key={lang}
                to={`/search?language=${encodeURIComponent(lang)}`}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] transition-colors"
              >
                {lang}
              </Link>
            ))}
          </div>
        </div>

        {/* Live GitHub Discovery Preview directly on Landing */}
        <div className="mt-12">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Live Open Source Discovery
            </h2>
            <Link to="/discover" className="text-xs font-medium text-[var(--accent)] hover:underline">
              View full discovery feed →
            </Link>
          </div>

          {featuredQuery.isLoading ? (
            <div className="grid gap-4 md:grid-cols-3">
              <RepoCardSkeleton />
              <RepoCardSkeleton />
              <RepoCardSkeleton />
            </div>
          ) : featuredRepos.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-3">
              {featuredRepos.map((repo) => (
                <Link key={repo.id} to={`/repo/${repo.owner}/${repo.name}`}>
                  <Card className="h-full p-5 hover:border-[var(--border-hover)] flex flex-col justify-between transition-colors">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <img
                            src={repo.owner_avatar_url || `https://github.com/${repo.owner}.png?size=48`}
                            alt={repo.owner}
                            className="h-5 w-5 rounded-full border border-[var(--border-subtle)] shrink-0"
                            loading="lazy"
                          />
                          <span className="font-mono text-sm font-semibold text-[var(--text-primary)] truncate">
                            {repo.full_name}
                          </span>
                        </span>
                        <Badge variant="neutral" className="font-mono shrink-0 tabular-nums">
                          <Star className="h-3 w-3 text-amber-400" />
                          {formatCompactNumber(repo.star_count)}
                        </Badge>
                      </div>
                      <p className="mt-2.5 text-sm text-[var(--text-secondary)] line-clamp-3">
                        {repo.editorial_summary || repo.description || 'Public open source project on GitHub.'}
                      </p>
                    </div>
                    <div className="mt-4 flex items-center justify-between text-xs text-[var(--text-muted)] pt-3 border-t border-[var(--border-subtle)]">
                      <span>{repo.primary_language || 'Multi-language'}</span>
                      <span>{repo.feed_reason || `Quality ${repo.quality_score}/100`}</span>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          ) : (
            <Card className="p-6 bg-[var(--bg-secondary)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Live GitHub discovery feed is ready.
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Open Discover or Search to browse repositories directly from GitHub&apos;s public API.
                </p>
              </div>
              <Button variant="primary" size="sm" onClick={() => navigate('/discover')}>
                Open Discover
              </Button>
            </Card>
          )}
        </div>
      </section>

      {/* How Discovery Works */}
      <section className="border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]/50 py-14">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-xl sm:text-2xl font-semibold tracking-editorial">Built for Engineering Craft</h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-2xl">
            Designed to surface remarkable code immediately while preserving optional maintainer workflows.
          </p>

          <div className="mt-8 grid gap-5 md:grid-cols-3">
            <Card className="p-5">
              <Sparkles className="h-5 w-5 text-[var(--accent)]" />
              <h3 className="mt-3 text-base font-semibold">Adaptive For You Without Login</h3>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                For You learns locally from the languages, topics, and READMEs you explore while reserving 20% of slots
                for fresh &lt;100-star releases.
              </p>
            </Card>

            <Card className="p-5">
              <Layers className="h-5 w-5 text-[var(--accent)]" />
              <h3 className="mt-3 text-base font-semibold">Instant My Stack Toolbox</h3>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                Save repositories, organize custom collections, check upstream GitHub status, and import/export JSON or
                Markdown right in your browser.
              </p>
            </Card>

            <Card className="p-5">
              <ShieldCheck className="h-5 w-5 text-[var(--accent)]" />
              <h3 className="mt-3 text-base font-semibold">Optional Maintainer Controls</h3>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)] leading-relaxed">
                Connect GitHub only when you want to star projects on GitHub, submit repositories you maintain, or sync
                your stack across devices.
              </p>
            </Card>
          </div>
        </div>
      </section>

      {/* Creator CTA Footer */}
      <section className="border-t border-[var(--border-subtle)] py-12">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <h2 className="text-lg sm:text-xl font-semibold tracking-editorial">Shipping open source software?</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Public repositories are discovered automatically—or verify ownership to customize your listing.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button variant="primary" onClick={() => navigate('/discover')}>
              <Compass className="h-4 w-4" />
              Browse Discover
            </Button>
            <Button variant="outline" onClick={() => navigate('/submit')}>
              <GitBranch className="h-4 w-4" />
              Submit or Claim Repo
            </Button>
          </div>
        </div>
      </section>

      <ConnectGitHubModal
        open={connectOpen}
        reason="connect"
        onClose={() => setConnectOpen(false)}
      />
    </div>
  );
}
