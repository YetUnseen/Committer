import { Link } from 'react-router-dom';
import { ExternalLink, Github, ShieldCheck } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';
import type { Repository } from '@/types/domain';

interface ScopeUpgradeModalProps {
  repo: Repository | null;
  onClose: () => void;
  onAuthorize: () => void;
}

export function ScopeUpgradeModal({ repo, onClose, onAuthorize }: ScopeUpgradeModalProps) {
  const { isConfigured, user } = useAuth();

  return (
    <Modal
      open={Boolean(repo)}
      onClose={onClose}
      title="Authorize GitHub Starring"
      description="Committer keeps browsing completely public and only requests GitHub OAuth when you choose to star a repository."
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3.5 text-sm text-[var(--text-secondary)]">
          To star <span className="font-mono text-[var(--text-primary)]">{repo?.full_name}</span> directly on GitHub,
          grant the minimal <code className="font-mono text-xs text-[var(--accent)]">public_repo</code> scope through
          GitHub OAuth (private repositories are never requested).
        </div>

        <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>Your GitHub token is encrypted on the server and never exposed to client scripts.</span>
        </div>

        {!isConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            GitHub OAuth is not configured on this environment. You can star directly on GitHub.com or configure Supabase
            in{' '}
            <Link to="/settings" onClick={onClose} className="underline text-[var(--accent)]">
              Settings
            </Link>
            .
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {repo && (
            <a href={repo.github_url} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" type="button">
                <ExternalLink className="h-3.5 w-3.5" />
                Open on GitHub
              </Button>
            </a>
          )}
          {isConfigured && (
            <Button variant="primary" onClick={onAuthorize}>
              <Github className="h-4 w-4" />
              {user ? 'Reconnect GitHub' : 'Connect GitHub to Star'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
