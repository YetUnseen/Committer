import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Github,
  Link2,
  Loader2,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { parseGitHubUrl, validatePublicHttpUrl } from '@/lib/github-utils';
import { invokeEdgeFunction, EdgeFunctionError, supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { formatRelativeAge } from '@/lib/constants';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Input, Textarea } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/EmptyState';
import { RepoPreview } from '@/components/repo/RepoPreview';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { cn } from '@/lib/cn';
import type { RepoPreviewResponse, Repository, UserGitHubRepoItem } from '@/types/domain';

type SubmitTab = 'url' | 'connect' | 'status';

interface SubmissionHistoryRow {
  id: string;
  status: string;
  notes: string | null;
  submitted_at: string;
  repositories: Pick<Repository, 'id' | 'owner' | 'name' | 'full_name' | 'quality_score' | 'moderation_status' | 'moderation_reason'> | null;
}

export function SubmitPage() {
  useDocumentMeta('Submit Repository', 'Submit a public GitHub repository with automatic metadata extraction and quality checks.');
  const { isConfigured, user, signInWithGitHub } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<SubmitTab>('url');
  const [urlInput, setUrlInput] = useState('');
  const [repoFilter, setRepoFilter] = useState('');
  const [previewData, setPreviewData] = useState<RepoPreviewResponse | null>(null);
  const [editorialSummary, setEditorialSummary] = useState('');
  const [customWebsiteUrl, setCustomWebsiteUrl] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const parsedClientUrl = useMemo(() => parseGitHubUrl(urlInput), [urlInput]);
  const websiteUrlError = useMemo(() => {
    if (!customWebsiteUrl.trim() || previewData?.preview.website_url) return null;
    return validatePublicHttpUrl(customWebsiteUrl) ? null : 'Enter a valid public https:// or http:// URL.';
  }, [customWebsiteUrl, previewData?.preview.website_url]);

  const userReposQuery = useQuery({
    queryKey: ['github-user-repos', user?.id],
    enabled: Boolean(isConfigured && user && tab === 'connect'),
    queryFn: async () => {
      const res = await invokeEdgeFunction<{ repos: UserGitHubRepoItem[] }>('github-user-repos', {
        method: 'GET',
      });
      return res.repos || [];
    },
  });

  const submissionsQuery = useQuery({
    queryKey: ['my-submissions', user?.id],
    enabled: Boolean(supabase && user && tab === 'status'),
    queryFn: async () => {
      if (!supabase || !user) return [] as SubmissionHistoryRow[];
      const { data, error } = await supabase
        .from('submissions')
        .select('id, status, notes, submitted_at, repositories(id, owner, name, full_name, quality_score, moderation_status, moderation_reason)')
        .eq('user_id', user.id)
        .order('submitted_at', { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data || []) as unknown as SubmissionHistoryRow[];
    },
  });

  const filteredUserRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    const list = userReposQuery.data || [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q) ||
        (r.primary_language || '').toLowerCase().includes(q),
    );
  }, [repoFilter, userReposQuery.data]);

  const inspectRepository = async (targetUrl: string) => {
    setInspectError(null);
    setInspecting(true);
    try {
      const res = await invokeEdgeFunction<RepoPreviewResponse>('github-preview-repo', {
        method: 'POST',
        body: { url: targetUrl },
      });
      setPreviewData(res);
      setEditorialSummary('');
      setCustomWebsiteUrl(res.preview.website_url || '');
    } catch (err) {
      const message =
        err instanceof EdgeFunctionError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not inspect repository.';
      setInspectError(message);
      setPreviewData(null);
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!previewData || websiteUrlError) return;
    setSubmitting(true);
    try {
      const res = await invokeEdgeFunction<{
        repository_id: string;
        owner: string;
        name: string;
        moderation_status: string;
        updated: boolean;
      }>('submit-repository', {
        method: 'POST',
        body: {
          url: previewData.preview.github_url,
          editorial_summary: editorialSummary.trim() || undefined,
          website_url: !previewData.preview.website_url && customWebsiteUrl.trim() ? customWebsiteUrl.trim() : undefined,
        },
      });

      toast({
        title: res.updated ? 'Repository listing updated' : 'Repository submitted',
        description:
          res.moderation_status === 'approved'
            ? `${res.owner}/${res.name} is now live in the discovery feed.`
            : `${res.owner}/${res.name} was queued for moderator review.`,
        tone: 'success',
      });

      navigate(`/repo/${res.owner}/${res.name}`);
    } catch (err) {
      toast({
        title: 'Submission failed',
        description: err instanceof Error ? err.message : 'Please verify repository eligibility and try again.',
        tone: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isConfigured || !user) {
    return (
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-8">
        <div className="mb-6">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Submit or Claim a Repository</h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Committer automatically indexes public GitHub repositories for discovery. Connecting GitHub is only needed
            when you want to claim maintainer ownership, add editorial context, or track creator analytics.
          </p>
        </div>

        <EmptyState
          icon={<Github className="h-5 w-5" />}
          title="Connect GitHub to verify maintainer ownership"
          description="Minimal read-only GitHub scopes confirm repository permissions before publishing or claiming a maintainer listing."
          action={
            <>
              <Button variant="primary" onClick={() => setConnectModalOpen(true)}>
                <Github className="h-4 w-4" />
                Connect GitHub to Submit
              </Button>
              <Link to="/discover">
                <Button variant="secondary">Back to Discover</Button>
              </Link>
            </>
          }
        />

        <ConnectGitHubModal
          open={connectModalOpen}
          reason="submit"
          onClose={() => setConnectModalOpen(false)}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-5">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Submit a Repository</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Submit or refresh any public GitHub repository you own or maintain. Metadata is extracted directly from GitHub.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('url');
              setInspectError(null);
            }}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer',
              tab === 'url'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <Link2 className="h-4 w-4" />
            Paste GitHub URL
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('connect');
              setInspectError(null);
            }}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer',
              tab === 'connect'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <Github className="h-4 w-4" />
            My GitHub Repositories
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('status');
              setPreviewData(null);
              setInspectError(null);
            }}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer',
              tab === 'status'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
            )}
          >
            <ClipboardList className="h-4 w-4" />
            Submission Status
          </button>
        </div>
      </div>

      {/* Method B: Paste GitHub URL */}
      {tab === 'url' && !previewData && (
        <Card className="p-5 sm:p-6 space-y-4">
          <div>
            <label htmlFor="github-url-input" className="block text-sm font-medium text-[var(--text-primary)]">
              GitHub Repository URL
            </label>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Supports <code className="font-mono">https://github.com/owner/repository</code> or{' '}
              <code className="font-mono">owner/repository</code>.
            </p>
            <div className="mt-3 flex flex-col sm:flex-row gap-2.5">
              <Input
                id="github-url-input"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://github.com/owner/repository"
                className="font-mono text-xs sm:text-sm"
              />
              <Button
                variant="primary"
                loading={inspecting}
                disabled={!parsedClientUrl}
                onClick={() => parsedClientUrl && inspectRepository(parsedClientUrl.canonicalUrl)}
              >
                <Sparkles className="h-4 w-4" />
                Inspect Repository
              </Button>
            </div>
            {urlInput.trim().length > 0 && !parsedClientUrl && (
              <p className="mt-2 text-xs text-red-400">
                Enter a valid public GitHub repository URL (e.g. https://github.com/owner/repo).
              </p>
            )}
            {parsedClientUrl && (
              <p className="mt-2 text-xs text-[var(--text-muted)] font-mono">
                Target: {parsedClientUrl.canonicalUrl}
              </p>
            )}
          </div>
        </Card>
      )}

      {/* Method A: Connect GitHub */}
      {tab === 'connect' && !previewData && (
        <Card className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Repositories You Manage</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Filtered to public repositories where you are an owner or maintainer.
              </p>
            </div>
            <div className="relative sm:w-64">
              <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-3 pointer-events-none" />
              <Input
                value={repoFilter}
                onChange={(e) => setRepoFilter(e.target.value)}
                placeholder="Filter your repos..."
                className="pl-9"
              />
            </div>
          </div>

          {userReposQuery.isLoading ? (
            <div className="flex items-center justify-center py-10 text-sm text-[var(--text-secondary)] gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading your GitHub repositories...
            </div>
          ) : userReposQuery.isError ? (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300 flex items-center justify-between gap-3">
              <span>
                {userReposQuery.error instanceof Error
                  ? userReposQuery.error.message
                  : 'Could not list your GitHub repositories.'}
              </span>
              <Button size="sm" variant="secondary" onClick={() => signInWithGitHub()}>
                Reconnect GitHub
              </Button>
            </div>
          ) : filteredUserRepos.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--text-secondary)]">
              No matching public repositories found on your GitHub account.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] max-h-96 overflow-y-auto">
              {filteredUserRepos.map((item) => (
                <div
                  key={item.github_repository_id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 hover:bg-[var(--bg-secondary)]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium text-[var(--text-primary)] truncate">
                        {item.full_name}
                      </span>
                      {item.permission_role && <Badge variant="accent">{item.permission_role}</Badge>}
                      {item.primary_language && <Badge variant="neutral">{item.primary_language}</Badge>}
                      {item.is_fork && <Badge variant="warning">Fork</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-secondary)] line-clamp-1">
                      {item.description || 'No description on GitHub.'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={inspecting}
                    onClick={() => inspectRepository(item.github_url)}
                  >
                    Select &amp; Preview
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Submission Status Tab */}
      {tab === 'status' && (
        <div className="space-y-3">
          {submissionsQuery.isLoading ? (
            <div className="flex items-center justify-center py-10 text-sm text-[var(--text-secondary)] gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading submission history...
            </div>
          ) : (submissionsQuery.data || []).length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="h-5 w-5" />}
              title="No submissions yet"
              description="Repositories you submit or update will appear here with their moderation status and quality score."
            />
          ) : (
            (submissionsQuery.data || []).map((row) => (
              <Card key={row.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {row.repositories ? (
                      <Link
                        to={`/repo/${row.repositories.owner}/${row.repositories.name}`}
                        className="font-mono text-sm font-semibold hover:text-[var(--accent)]"
                      >
                        {row.repositories.full_name}
                      </Link>
                    ) : (
                      <span className="font-mono text-sm">Repository</span>
                    )}
                    <Badge
                      variant={
                        row.status === 'approved' ? 'success' : row.status === 'rejected' ? 'danger' : 'warning'
                      }
                    >
                      {row.status}
                    </Badge>
                    {row.repositories && <Badge variant="neutral">Quality {row.repositories.quality_score}/100</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {row.notes || 'Submission'} · {formatRelativeAge(row.submitted_at)}
                  </p>
                  {row.repositories?.moderation_reason && (
                    <p className="mt-1 text-xs text-amber-300">{row.repositories.moderation_reason}</p>
                  )}
                </div>
                {row.repositories && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => inspectRepository(`https://github.com/${row.repositories!.full_name}`)}
                  >
                    Refresh &amp; Update
                  </Button>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* Inspection Error */}
      {inspectError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex items-start gap-3 text-sm text-red-300">
          <XCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">Could not inspect repository</p>
            <p className="mt-0.5 text-xs text-red-200/80">{inspectError}</p>
          </div>
        </div>
      )}

      {/* Preview & Quality Gate Confirmation */}
      {previewData && (
        <div className="space-y-5">
          {!previewData.preview.can_manage && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex items-start gap-3 text-sm text-red-300">
              <Lock className="h-5 w-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Permission verification failed</p>
                <p className="text-xs text-red-200/80 mt-0.5">
                  You do not appear to own or hold maintainer/push permissions on{' '}
                  <code className="font-mono">{previewData.preview.full_name}</code>. To protect creators, Committer only
                  allows authorized maintainers to publish or update listings.
                </p>
              </div>
            </div>
          )}

          {previewData.duplicate.exists && (
            <div
              className={cn(
                'rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3',
                previewData.duplicate.is_owner_submitter
                  ? 'border-blue-500/30 bg-[var(--accent-soft)]'
                  : 'border-amber-500/30 bg-amber-500/10',
              )}
            >
              <div className="flex items-start gap-2.5 text-sm">
                <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-amber-400" />
                <div>
                  <p className="font-medium text-[var(--text-primary)]">
                    {previewData.duplicate.is_owner_submitter
                      ? 'You previously submitted this repository'
                      : `${previewData.duplicate.full_name} is already listed on Committer`}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {previewData.duplicate.is_owner_submitter
                      ? 'Confirming below will refresh its GitHub metadata and update your existing listing.'
                      : 'Canonical duplicate protection prevents non-owners from overwriting an existing listing.'}
                  </p>
                </div>
              </div>
              <Link to={`/repo/${previewData.preview.owner}/${previewData.preview.name}`}>
                <Button size="sm" variant="secondary">
                  View Existing Listing
                </Button>
              </Link>
            </div>
          )}

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {previewData.preview.quality.passed ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-400" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-red-400" />
                )}
                <h2 className="text-sm font-semibold">Automated Quality Validation</h2>
              </div>
              <Badge
                variant={
                  !previewData.preview.quality.passed
                    ? 'danger'
                    : previewData.preview.quality.moderationStatus === 'approved'
                      ? 'success'
                      : 'warning'
                }
              >
                Score {previewData.preview.quality.qualityScore}/100 · {previewData.preview.quality.moderationStatus}
              </Badge>
            </div>

            {previewData.preview.quality.failures.length > 0 && (
              <ul className="space-y-1.5 text-xs text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-3">
                {previewData.preview.quality.failures.map((fail, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{fail}</span>
                  </li>
                ))}
              </ul>
            )}

            {previewData.preview.quality.warnings.length > 0 && (
              <ul className="space-y-1 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg p-3">
                {previewData.preview.quality.warnings.map((warn, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>{warn}</span>
                  </li>
                ))}
              </ul>
            )}

            {previewData.preview.quality.passed && (
              <p className="flex items-center gap-1.5 text-xs text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Passed mandatory checks (public, non-archived, meaningful README, recent commit activity, originality).
              </p>
            )}
          </Card>

          <Card className="overflow-hidden">
            <RepoPreview repo={previewData.preview} />
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-mono text-base font-semibold">{previewData.preview.full_name}</h3>
                  <p className="text-sm text-[var(--text-secondary)] mt-1">
                    {editorialSummary.trim() || previewData.preview.description || 'No description on GitHub.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs font-mono">
                  {previewData.preview.primary_language && <Badge>{previewData.preview.primary_language}</Badge>}
                  <Badge>★ {previewData.preview.star_count.toLocaleString()}</Badge>
                </div>
              </div>

              <div className="grid gap-4 pt-3 border-t border-[var(--border-subtle)] sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Optional short editorial summary
                  </label>
                  <Textarea
                    rows={2}
                    maxLength={280}
                    value={editorialSummary}
                    onChange={(e) => setEditorialSummary(e.target.value)}
                    placeholder="Optional concise pitch for fellow developers..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Live demo / website URL {!previewData.preview.website_url && '(optional)'}
                  </label>
                  <Input
                    type="url"
                    value={customWebsiteUrl}
                    disabled={Boolean(previewData.preview.website_url)}
                    onChange={(e) => setCustomWebsiteUrl(e.target.value)}
                    placeholder="https://your-project-demo.dev"
                  />
                  {websiteUrlError && <p className="mt-1 text-xs text-red-400">{websiteUrlError}</p>}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
                <Button variant="ghost" onClick={() => setPreviewData(null)}>
                  Cancel &amp; Choose Another
                </Button>
                <Button
                  variant="primary"
                  loading={submitting}
                  disabled={
                    !previewData.preview.can_manage ||
                    !previewData.preview.quality.passed ||
                    Boolean(websiteUrlError) ||
                    (previewData.duplicate.exists && !previewData.duplicate.is_owner_submitter)
                  }
                  onClick={handleConfirmSubmit}
                >
                  {previewData.duplicate.is_owner_submitter ? 'Update Existing Listing' : 'Confirm & Publish Repository'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
