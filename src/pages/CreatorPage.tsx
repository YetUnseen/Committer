import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Bookmark,
  BookOpen,
  Copy,
  Eye,
  GitFork,
  Github,
  Globe,
  PlusSquare,
  Star,
  TrendingUp,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { RepoCardSkeleton } from '@/components/ui/Skeleton';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import type { CreatorRepoAnalytics } from '@/types/domain';

function StarSparkline({ snapshots }: { snapshots: Array<{ star_count: number; captured_at: string }> }) {
  if (!snapshots || snapshots.length < 2) {
    return (
      <p className="text-[11px] text-[var(--text-muted)]">
        Star trend chart populates as periodic GitHub sync snapshots accumulate.
      </p>
    );
  }

  const counts = snapshots.map((s) => s.star_count);
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  const span = Math.max(1, max - min);
  const width = 180;
  const height = 40;

  const points = counts
    .map((val, idx) => {
      const x = (idx / (counts.length - 1)) * width;
      const y = height - ((val - min) / span) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible" aria-label="GitHub star progression">
      <polyline fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={points} />
    </svg>
  );
}

export function CreatorPage() {
  useDocumentMeta('Creator Analytics', 'Track real GitHub repository metrics and Committer platform discovery engagement.');
  const { isConfigured, user } = useAuth();
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const creatorQuery = useQuery({
    queryKey: ['creator-dashboard', user?.id],
    enabled: Boolean(supabase && user),
    queryFn: async () => {
      if (!supabase) return [] as CreatorRepoAnalytics[];
      const { data, error } = await supabase.rpc('get_creator_dashboard');
      if (error) throw error;
      return (data || []) as CreatorRepoAnalytics[];
    },
  });

  if (!isConfigured || !user) {
    return (
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-8">
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="Creator Analytics Dashboard"
          description="Public developer profiles are viewable without login. Connect GitHub to access private maintainer analytics comparing GitHub star progression with Committer impressions, README opens, and stack saves."
          action={
            <>
              <Button variant="primary" onClick={() => setConnectModalOpen(true)}>
                <Github className="h-4 w-4" />
                Connect GitHub for Analytics
              </Button>
              <Link to="/discover">
                <Button variant="secondary">Back to Discover</Button>
              </Link>
            </>
          }
        />

        <ConnectGitHubModal
          open={connectModalOpen}
          reason="creator"
          onClose={() => setConnectModalOpen(false)}
        />
      </div>
    );
  }

  const repos = creatorQuery.data || [];
  const totals = repos.reduce(
    (acc, r) => ({
      impressions: acc.impressions + r.platform_impressions,
      readmeOpens: acc.readmeOpens + r.platform_readme_opens,
      stackSaves: acc.stackSaves + r.platform_stack_saves,
      demoOpens: acc.demoOpens + r.platform_demo_opens,
    }),
    { impressions: 0, readmeOpens: 0, stackSaves: 0, demoOpens: 0 },
  );

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Creator Analytics</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Real GitHub repository health alongside live Committer discovery analytics.
          </p>
        </div>
        <Link to="/submit">
          <Button variant="primary" size="sm">
            <PlusSquare className="h-3.5 w-3.5" />
            Submit Repository
          </Button>
        </Link>
      </div>

      {/* Platform Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Feed Impressions', value: totals.impressions, icon: Eye },
          { label: 'README Opens', value: totals.readmeOpens, icon: BookOpen },
          { label: 'Stack Saves', value: totals.stackSaves, icon: Bookmark },
          { label: 'Live Demo Visits', value: totals.demoOpens, icon: Globe },
        ].map(({ label, value, icon: Icon }) => (
          <Card key={label} className="p-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>{label}</span>
              <Icon className="h-3.5 w-3.5 text-[var(--accent)]" />
            </div>
            <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{formatCompactNumber(value)}</p>
          </Card>
        ))}
      </div>

      {creatorQuery.isLoading ? (
        <div className="grid gap-4">
          <RepoCardSkeleton />
        </div>
      ) : repos.length === 0 ? (
        <EmptyState
          icon={<TrendingUp className="h-5 w-5" />}
          title="No submitted repositories yet"
          description="Publish one of your public GitHub repositories to start tracking impressions, README opens, and stack saves."
          action={
            <Link to="/submit">
              <Button variant="primary">Submit Your First Repository</Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-4">
          {repos.map((item) => (
            <Card key={item.repository_id} className="p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/repo/${item.owner}/${item.name}`}
                      className="font-mono text-base font-semibold hover:text-[var(--accent)]"
                    >
                      {item.full_name}
                    </Link>
                    <Badge
                      variant={
                        item.moderation_status === 'approved'
                          ? 'success'
                          : item.moderation_status === 'rejected'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {item.moderation_status}
                    </Badge>
                    <Badge variant="neutral">Quality {item.quality_score}/100</Badge>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Submitted {formatRelativeAge(item.submitted_at)} · Last synced {formatRelativeAge(item.last_synced_at)}
                  </p>
                  {item.moderation_reason && (
                    <p className="mt-1 text-xs text-amber-300">{item.moderation_reason}</p>
                  )}
                </div>

                <Link to="/submit">
                  <Button size="sm" variant="outline">
                    Manage Listing
                  </Button>
                </Link>
              </div>

              {/* Clearly separated GitHub vs Committer Analytics */}
              <div className="grid gap-4 md:grid-cols-2 pt-3 border-t border-[var(--border-subtle)]">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    GitHub Metrics
                  </p>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Star className="h-3.5 w-3.5 text-amber-400" />
                      {item.github_star_count.toLocaleString()} stars
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <GitFork className="h-3.5 w-3.5" />
                      {item.github_fork_count.toLocaleString()} forks
                    </span>
                    <span>{item.github_watcher_count.toLocaleString()} watchers</span>
                  </div>
                  <StarSparkline snapshots={item.star_snapshots || []} />
                </div>

                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Committer Platform Analytics
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div>
                      <span className="text-[var(--text-muted)] block">Impressions</span>
                      <span className="font-mono font-semibold">{item.platform_impressions}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">README opens</span>
                      <span className="font-mono font-semibold">{item.platform_readme_opens}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Stack saves</span>
                      <span className="font-mono font-semibold">{item.platform_stack_saves}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">Demo visits</span>
                      <span className="font-mono font-semibold">{item.platform_demo_opens}</span>
                    </div>
                    <div className="inline-flex flex-col">
                      <span className="text-[var(--text-muted)] flex items-center gap-1">
                        <Copy className="h-3 w-3" />
                        Clones
                      </span>
                      <span className="font-mono font-semibold">{item.platform_clone_copies}</span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">7d signals</span>
                      <span className="font-mono font-semibold text-emerald-400">+{item.platform_engagement_7d}</span>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
