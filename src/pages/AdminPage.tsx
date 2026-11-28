import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, History, ShieldAlert, Trash2, UserCheck, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { cn } from '@/lib/cn';
import type { Profile, Repository } from '@/types/domain';

type AdminTab = 'queue' | 'history' | 'users' | 'logs';

interface ModerationLogRow {
  id: string;
  action: string;
  reason: string | null;
  created_at: string;
  repositories?: { full_name: string } | null;
  profiles?: { github_username: string } | null;
}

export function AdminPage() {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AdminTab>('queue');

  const isAdmin = Boolean(user && profile?.role === 'admin' && !profile?.is_suspended);

  const queueQuery = useQuery({
    queryKey: ['admin-queue'],
    enabled: Boolean(supabase && isAdmin),
    queryFn: async () => {
      if (!supabase) return [] as Repository[];
      const { data, error } = await supabase
        .from('repositories')
        .select('*')
        .in('moderation_status', ['flagged', 'pending'])
        .order('submitted_at', { ascending: false });
      if (error) throw error;
      return (data || []) as Repository[];
    },
  });

  const historyQuery = useQuery({
    queryKey: ['admin-history'],
    enabled: Boolean(supabase && isAdmin && tab === 'history'),
    queryFn: async () => {
      if (!supabase) return [] as Repository[];
      const { data, error } = await supabase
        .from('repositories')
        .select('*')
        .order('submitted_at', { ascending: false })
        .limit(40);
      if (error) throw error;
      return (data || []) as Repository[];
    },
  });

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    enabled: Boolean(supabase && isAdmin && tab === 'users'),
    queryFn: async () => {
      if (!supabase) return [] as Profile[];
      const { data, error } = await supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(50);
      if (error) throw error;
      return (data || []) as Profile[];
    },
  });

  const logsQuery = useQuery({
    queryKey: ['admin-logs'],
    enabled: Boolean(supabase && isAdmin && tab === 'logs'),
    queryFn: async () => {
      if (!supabase) return [] as ModerationLogRow[];
      const { data, error } = await supabase
        .from('moderation_logs')
        .select('id, action, reason, created_at, repositories(full_name)')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data || []) as unknown as ModerationLogRow[];
    },
  });

  const handleModerate = async (repoId: string, action: 'approve' | 'reject' | 'remove_spam', reason?: string) => {
    if (!supabase) return;
    const { error } = await supabase.rpc('admin_moderate_repository', {
      p_repository_id: repoId,
      p_action: action,
      p_reason: reason || null,
    });
    if (error) {
      toast({ title: 'Moderation action failed', description: error.message, tone: 'error' });
      return;
    }
    toast({ title: `Repository ${action.replace('_', ' ')}`, tone: 'success' });
    await queryClient.invalidateQueries({ queryKey: ['admin-queue'] });
    await queryClient.invalidateQueries({ queryKey: ['admin-history'] });
    await queryClient.invalidateQueries({ queryKey: ['admin-logs'] });
    await queryClient.invalidateQueries({ queryKey: ['feed'] });
  };

  const handleToggleSuspension = async (targetUser: Profile) => {
    if (!supabase) return;
    const { error } = await supabase.rpc('admin_set_user_suspension', {
      p_target_user_id: targetUser.id,
      p_suspend: !targetUser.is_suspended,
      p_reason: !targetUser.is_suspended ? 'Suspended by administrator' : 'Reinstated by administrator',
    });
    if (error) {
      toast({ title: 'Account update failed', description: error.message, tone: 'error' });
      return;
    }
    toast({
      title: targetUser.is_suspended ? 'Account reinstated' : 'Account suspended',
      description: `@${targetUser.github_username}`,
      tone: 'info',
    });
    await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    await queryClient.invalidateQueries({ queryKey: ['admin-logs'] });
  };

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10">
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5" />}
          title="Administrator access required"
          description="This moderation dashboard is restricted to verified administrator accounts enforced by PostgreSQL Row Level Security."
          action={
            <Link to="/discover">
              <Button variant="primary">Return to Discovery Feed</Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-5">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">Moderation Dashboard</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Review flagged submissions, remove spam, manage account suspensions, and inspect audit history.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { id: 'queue' as const, label: `Review Queue (${queueQuery.data?.length ?? 0})` },
            { id: 'history' as const, label: 'Submission History' },
            { id: 'users' as const, label: 'Accounts' },
            { id: 'logs' as const, label: 'Audit Log' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium cursor-pointer transition-colors',
                tab === item.id
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'queue' && (
        <div className="space-y-3">
          {(queueQuery.data || []).length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title="Moderation queue is clear"
              description="No flagged or pending repository submissions require review."
            />
          ) : (
            (queueQuery.data || []).map((repo) => (
              <Card key={repo.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/repo/${repo.owner}/${repo.name}`} className="font-mono text-sm font-semibold hover:text-[var(--accent)]">
                      {repo.full_name}
                    </Link>
                    <Badge variant="warning">{repo.moderation_status}</Badge>
                    <Badge variant="neutral">Score {repo.quality_score}/100</Badge>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">{repo.moderation_reason || repo.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button size="sm" variant="primary" onClick={() => handleModerate(repo.id, 'approve')}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => handleModerate(repo.id, 'reject', 'Did not meet quality guidelines')}>
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => handleModerate(repo.id, 'remove_spam', 'Removed as spam')}>
                    <Trash2 className="h-3.5 w-3.5" />
                    Spam
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2.5">
          {(historyQuery.data || []).map((repo) => (
            <Card key={repo.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Link to={`/repo/${repo.owner}/${repo.name}`} className="font-mono text-sm font-medium hover:text-[var(--accent)]">
                    {repo.full_name}
                  </Link>
                  <Badge variant={repo.moderation_status === 'approved' ? 'success' : repo.moderation_status === 'rejected' ? 'danger' : 'warning'}>
                    {repo.moderation_status}
                  </Badge>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Submitted {formatRelativeAge(repo.submitted_at)} · Quality {repo.quality_score}/100
                </p>
              </div>
              <div className="flex items-center gap-2">
                {repo.moderation_status !== 'approved' && (
                  <Button size="sm" variant="secondary" onClick={() => handleModerate(repo.id, 'approve')}>
                    Approve
                  </Button>
                )}
                {repo.moderation_status !== 'rejected' && (
                  <Button size="sm" variant="ghost" onClick={() => handleModerate(repo.id, 'reject', 'Removed by moderator')}>
                    Reject
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-2.5">
          {(usersQuery.data || []).map((acct) => (
            <Card key={acct.id} className="p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={acct.avatar_url || `https://github.com/${acct.github_username}.png?size=64`}
                  alt={acct.github_username}
                  className="h-8 w-8 rounded-full border border-[var(--border-subtle)]"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-medium truncate">@{acct.github_username}</span>
                    {acct.role === 'admin' && <Badge variant="accent">admin</Badge>}
                    {acct.is_suspended && <Badge variant="danger">suspended</Badge>}
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">Joined {formatRelativeAge(acct.created_at)}</p>
                </div>
              </div>

              {acct.id !== user?.id && (
                <Button
                  size="sm"
                  variant={acct.is_suspended ? 'secondary' : 'danger'}
                  onClick={() => handleToggleSuspension(acct)}
                >
                  {acct.is_suspended ? (
                    <>
                      <UserCheck className="h-3.5 w-3.5" />
                      Unsuspend
                    </>
                  ) : (
                    <>
                      <Ban className="h-3.5 w-3.5" />
                      Suspend
                    </>
                  )}
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-2">
          {(logsQuery.data || []).length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" />}
              title="No moderation logs yet"
              description="Moderator actions are recorded here automatically."
            />
          ) : (
            (logsQuery.data || []).map((log) => (
              <Card key={log.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-mono font-semibold text-[var(--text-primary)]">{log.action}</span>
                  {log.repositories?.full_name && (
                    <span className="ml-2 font-mono text-[var(--accent)]">{log.repositories.full_name}</span>
                  )}
                  {log.reason && <p className="text-[var(--text-secondary)] mt-0.5">{log.reason}</p>}
                </div>
                <span className="text-[var(--text-muted)] shrink-0">{formatRelativeAge(log.created_at)}</span>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
