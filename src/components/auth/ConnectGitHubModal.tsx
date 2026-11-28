import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, Github, ShieldCheck } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';
import type { Repository } from '@/types/domain';

export type ConnectGitHubReason = 'connect' | 'star' | 'submit' | 'creator' | 'sync_stack';

interface ConnectGitHubModalProps {
  open: boolean;
  reason?: ConnectGitHubReason;
  repo?: Repository | null;
  onClose: () => void;
}

const REASON_COPY: Record<
  ConnectGitHubReason,
  { title: string; subtitle: string; scopes: string[]; note: string }
> = {
  connect: {
    title: 'Connect GitHub (Optional)',
    subtitle:
      'Browsing, searching, reading READMEs, personalized For You, and My Stack collections all work without signing in.',
    scopes: ['read:user', 'user:email'],
    note: 'Connect GitHub only if you want to star repositories on GitHub, submit repositories you maintain, view creator analytics, or sync your stack across devices.',
  },
  star: {
    title: 'Authorize GitHub Starring',
    subtitle:
      'Starring modifies your real GitHub account, so it requires your explicit GitHub authorization.',
    scopes: ['read:user', 'user:email', 'public_repo'],
    note: 'Committer requests only public_repo scope for public starring—never private repository access. Your token is encrypted on the server.',
  },
  submit: {
    title: 'Verify Repository Ownership',
    subtitle:
      'Committer automatically indexes public GitHub repositories. Sign in only when you want to submit or claim maintainer ownership of a project.',
    scopes: ['read:user', 'user:email'],
    note: 'Minimum read-only identity scopes are requested so we can verify maintainer permissions via GitHub.',
  },
  creator: {
    title: 'Sign in for Creator Analytics',
    subtitle:
      'Public developer profiles are open to everyone. Private creator engagement dashboards require GitHub verification.',
    scopes: ['read:user', 'user:email'],
    note: 'Minimal identity scopes verify which repositories you maintain.',
  },
  sync_stack: {
    title: 'Sync Local Stack to Cloud',
    subtitle:
      'Your saved repositories and collections already persist locally in this browser. Connect GitHub to back them up to your account.',
    scopes: ['read:user', 'user:email'],
    note: 'Your existing local collections and bookmarks can be imported with one click after signing in.',
  },
};

export function ConnectGitHubModal({
  open,
  reason = 'connect',
  repo = null,
  onClose,
}: ConnectGitHubModalProps) {
  const { isConfigured, signInWithGitHub } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const meta = REASON_COPY[reason];
  const extraScopes = reason === 'star' ? ['public_repo'] : [];

  const handleAuthorize = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await signInWithGitHub({ extraScopes });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start GitHub authorization.');
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={meta.title} description={meta.subtitle}>
      <div className="space-y-4">
        {repo && reason === 'star' && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-sm text-[var(--text-secondary)]">
            Target repository: <span className="font-mono text-[var(--text-primary)]">{repo.full_name}</span>
          </div>
        )}

        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 space-y-2 text-xs text-[var(--text-secondary)]">
          <div className="font-medium text-[var(--text-primary)]">Requested GitHub OAuth scopes</div>
          <div className="flex flex-wrap gap-1.5">
            {meta.scopes.map((scope) => (
              <code
                key={scope}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)]"
              >
                {scope}
              </code>
            ))}
          </div>
          <p className="leading-relaxed">{meta.note}</p>
        </div>

        <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
          <div className="flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>OAuth tokens are AES-GCM encrypted server-side and never exposed to client scripts.</span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="h-4 w-4 text-[var(--accent)] shrink-0 mt-0.5" />
            <span>Private repositories are never requested or accessed.</span>
          </div>
        </div>

        {!isConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1.5">
            <p className="font-medium">GitHub OAuth backend is not configured on this instance.</p>
            <p className="text-amber-200/80">
              All public discovery, search, README previews, and local My Stack collections continue working without an account.{' '}
              <Link to="/settings" onClick={onClose} className="underline text-[var(--accent)]">
                View setup details
              </Link>
              .
            </p>
          </div>
        )}

        {errorMsg && (
          <p className="text-xs text-red-400">{errorMsg}</p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Continue Browsing
          </Button>
          {repo && reason === 'star' && (
            <a href={repo.github_url} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" type="button">
                <ExternalLink className="h-3.5 w-3.5" />
                Star on GitHub.com
              </Button>
            </a>
          )}
          {isConfigured && (
            <Button variant="primary" loading={submitting} onClick={handleAuthorize}>
              <Github className="h-4 w-4" />
              Authorize with GitHub
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
