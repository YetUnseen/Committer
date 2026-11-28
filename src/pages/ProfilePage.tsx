import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Bookmark, Calendar, FolderGit2, Github, Settings, Sparkles, Star, User } from 'lucide-react';
import { loadAnonymousTelemetry } from '@/lib/anonymous-telemetry';
import { getLocalCollections, getLocalStack } from '@/lib/local-stack';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { cn } from '@/lib/cn';
import type { Repository } from '@/types/domain';

type ProfileTab = 'submitted' | 'saved' | 'starred';

export function ProfilePage() {
  useDocumentMeta('Profile', 'Your Committer discovery profile, saved stack, and optional GitHub link.');
  const { isConfigured, user, profile } = useAuth();
  const [tab, setTab] = useState<ProfileTab>('submitted');
  const [connectOpen, setConnectOpen] = useState(false);

  const profileReposQuery = useQuery({
    queryKey: ['profile-repos', user?.id, tab],
    enabled: Boolean(supabase && user),
    queryFn: async () => {
      if (!supabase || !user) return [] as Repository[];
      if (tab === 'submitted') {
        const { data, error } = await supabase
          .from('repositories')
          .select('*')
          .eq('submitted_by', user.id)
          .order('submitted_at', { ascending: false });
        if (error) throw error;
        return (data || []) as Repository[];
      }
      if (tab === 'saved') {
        const { data, error } = await supabase
          .from('bookmarks')
          .select('repositories(*)')
          .eq('user_id', user.id)
          .order('created_at', { ascending: false });
        if (error) throw error;
        return ((data || []) as unknown as Array<{ repositories: Repository }>)
          .map((d) => d.repositories)
          .filter(Boolean);
      }
      const { data, error } = await supabase
        .from('repository_stars')
        .select('repositories(*)')
        .eq('user_id', user.id)
        .order('starred_at', { ascending: false });
      if (error) throw error;
      return ((data || []) as unknown as Array<{ repositories: Repository }>)
        .map((d) => d.repositories)
        .filter(Boolean);
    },
  });

  if (!isConfigured || !user) {
    const localStack = getLocalStack();
    const localCols = getLocalCollections();
    const telemetry = loadAnonymousTelemetry();
    const topSignals = [
      ...Object.entries(telemetry.languages).map(([tag, s]) => ({ tag, score: s.score })),
      ...Object.entries(telemetry.topics).map(([tag, s]) => ({ tag, score: s.score })),
    ]
      .filter((entry) => entry.score > 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <Card className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-secondary)] shrink-0">
              <User className="h-6 w-6 text-[var(--accent)]" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-editorial">Local Discovery Profile</h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Browsing anonymously with {localStack.length} saved tool(s) across {localCols.length} collection(s).
              </p>
              {topSignals.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {topSignals.map((item) => (
                    <Badge key={item.tag} variant="accent" className="capitalize">
                      {item.tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 shrink-0">
            <Button variant="outline" size="sm" onClick={() => setConnectOpen(true)}>
              <Github className="h-3.5 w-3.5" />
              Connect GitHub
            </Button>
            <Link to="/settings">
              <Button variant="secondary" size="sm">
                <Settings className="h-3.5 w-3.5" />
                Settings
              </Button>
            </Link>
          </div>
        </Card>

        {localStack.length === 0 ? (
          <EmptyState
            icon={<Sparkles className="h-5 w-5" />}
            title="Start curating your local stack"
            description="Repositories you save, READMEs you open, and languages you explore shape your personalized For You feed right in your browser."
            action={
              <Link to="/discover">
                <Button variant="primary">Explore Discover</Button>
              </Link>
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold tracking-editorial">Recently Saved to My Stack</h2>
              <Link to="/stack" className="text-xs font-medium text-[var(--accent)] hover:underline">
                Manage My Stack →
              </Link>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {localStack.slice(0, 8).map((repo) => (
                <Link key={repo.id} to={`/repo/${repo.owner}/${repo.name}`}>
                  <Card className="p-4 hover:border-[var(--border-hover)] h-full flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-semibold truncate">{repo.full_name}</span>
                        <Badge variant="neutral" className="font-mono tabular-nums">
                          ★ {formatCompactNumber(repo.star_count)}
                        </Badge>
                      </div>
                      <p className="mt-1.5 text-xs text-[var(--text-secondary)] line-clamp-2">
                        {repo.editorial_summary || repo.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>{repo.primary_language || 'Code'}</span>
                      <span>Saved {formatRelativeAge(repo.saved_at)}</span>
                    </div>
                  </Card>
                </Link>
              ))}
            </div>
          </div>
        )}

        <ConnectGitHubModal open={connectOpen} reason="connect" onClose={() => setConnectOpen(false)} />
      </div>
    );
  }

  const list = profileReposQuery.data || [];

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <Card className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <img
            src={profile?.avatar_url || `https://github.com/${profile?.github_username || 'ghost'}.png?size=128`}
            alt={profile?.github_username || 'Avatar'}
            className="h-16 w-16 rounded-full border border-[var(--border-subtle)] shrink-0"
          />
          <div>
            <h1 className="text-xl font-semibold tracking-editorial">{profile?.display_name || profile?.github_username}</h1>
            <p className="font-mono text-xs text-[var(--text-muted)]">@{profile?.github_username}</p>
            {profile?.bio && <p className="mt-2 text-sm text-[var(--text-secondary)] max-w-xl">{profile.bio}</p>}

            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                Joined {formatRelativeAge(profile?.created_at)}
              </span>
            </div>

            {profile?.preferred_technologies && profile.preferred_technologies.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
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
          {profile?.github_username && (
            <Link to={`/u/${encodeURIComponent(profile.github_username)}`}>
              <Button variant="outline" size="sm">
                Public View
              </Button>
            </Link>
          )}
          <Link to="/creator">
            <Button variant="secondary" size="sm">
              <BarChart3 className="h-3.5 w-3.5" />
              Creator Analytics
            </Button>
          </Link>
          <Link to="/settings">
            <Button variant="outline" size="sm">
              <Settings className="h-3.5 w-3.5" />
              Settings
            </Button>
          </Link>
        </div>
      </Card>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
        {[
          { id: 'submitted' as const, label: 'Submitted', icon: FolderGit2 },
          { id: 'saved' as const, label: 'Saved to Stack', icon: Bookmark },
          { id: 'starred' as const, label: 'Starred', icon: Star },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium cursor-pointer transition-colors',
              tab === id
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Repository List */}
      {list.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 className="h-5 w-5" />}
          title={`No ${tab} repositories yet`}
          description={
            tab === 'submitted'
              ? 'Share your open source projects on Committer so fellow developers can discover them.'
              : 'Explore the discovery feed to save or star repositories.'
          }
          action={
            <Link to={tab === 'submitted' ? '/submit' : '/discover'}>
              <Button variant="primary">{tab === 'submitted' ? 'Submit Repository' : 'Browse Feed'}</Button>
            </Link>
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((repo) => (
            <Link key={repo.id} to={`/repo/${repo.owner}/${repo.name}`}>
              <Card className="p-4 hover:border-[var(--border-hover)] h-full flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold truncate">{repo.full_name}</span>
                    <Badge variant="neutral" className="font-mono tabular-nums">
                      ★ {formatCompactNumber(repo.star_count)}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] line-clamp-2">
                    {repo.editorial_summary || repo.description}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>{repo.primary_language || 'Code'}</span>
                  {tab === 'submitted' && <Badge variant="neutral">{repo.moderation_status}</Badge>}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
