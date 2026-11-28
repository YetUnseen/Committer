import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  Github,
  LayoutGrid,
  LayoutList,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Terminal,
  Unlink,
} from 'lucide-react';
import {
  getAnonymousPreferredTechnologies,
  resetAnonymousDismissedRepos,
  setAnonymousPreferredTechnologies,
} from '@/lib/anonymous-telemetry';
import { ONBOARDING_CATEGORIES } from '@/lib/constants';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { cn } from '@/lib/cn';
import type { FeedViewMode } from '@/types/domain';

export function SettingsPage() {
  useDocumentMeta('Settings', 'Manage GitHub OAuth connection, feed preferences, theme, and PWA settings.');
  const {
    isConfigured,
    user,
    profile,
    githubConnection,
    signInWithGitHub,
    signOut,
    refreshProfile,
    disconnectGitHub,
  } = useAuth();
  const { theme, setTheme } = useTheme();
  const { canInstall, installed, promptInstall } = usePwaInstall();
  const { toast } = useToast();

  const [selectedTech, setSelectedTech] = useState<string[]>(() =>
    profile?.preferred_technologies?.length ? profile.preferred_technologies : getAnonymousPreferredTechnologies(),
  );
  const [defaultMode, setDefaultMode] = useState<FeedViewMode>(() => {
    return window.localStorage.getItem('committer_view_mode') === 'compact' ? 'compact' : 'editorial';
  });
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  const [confirmResetHiddenOpen, setConfirmResetHiddenOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  useEffect(() => {
    if (profile?.preferred_technologies) {
      setSelectedTech(profile.preferred_technologies);
    }
  }, [profile?.preferred_technologies]);

  const toggleTech = (tech: string) => {
    setSelectedTech((prev) => (prev.includes(tech) ? prev.filter((t) => t !== tech) : [...prev, tech]));
  };

  const handleDefaultModeChange = (next: FeedViewMode) => {
    setDefaultMode(next);
    window.localStorage.setItem('committer_view_mode', next);
    toast({ title: `Default feed view set to ${next}`, tone: 'info' });
  };

  const handleSaveInterests = async () => {
    setAnonymousPreferredTechnologies(selectedTech);

    if (!supabase || !user) {
      toast({
        title: 'Preferences updated locally',
        description: 'Your For You discovery feed adapts immediately without an account.',
        tone: 'success',
      });
      return;
    }

    setSavingPrefs(true);
    try {
      const { error } = await supabase.rpc('save_user_interests', {
        p_technologies: selectedTech,
        p_mark_onboarding_complete: true,
      });
      if (error) throw error;
      await refreshProfile();
      toast({ title: 'Preferences updated', description: 'Your discovery feed will adapt immediately.', tone: 'success' });
    } catch (err) {
      toast({
        title: 'Could not save preferences',
        description: err instanceof Error ? err.message : 'Please try again.',
        tone: 'error',
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleResetHidden = async () => {
    resetAnonymousDismissedRepos();
    setConfirmResetHiddenOpen(false);

    if (!supabase || !user) {
      toast({ title: 'Hidden repositories restored', description: 'Previously hidden repos can appear again.', tone: 'success' });
      return;
    }

    const { error } = await supabase
      .from('user_interactions')
      .delete()
      .eq('user_id', user.id)
      .in('interaction_type', ['hide', 'not_interested']);
    if (error) {
      toast({ title: 'Could not reset hidden items', description: error.message, tone: 'error' });
    } else {
      toast({ title: 'Hidden repositories restored', description: 'Previously hidden repos can appear again.', tone: 'success' });
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectGitHub();
      setConfirmDisconnectOpen(false);
      toast({
        title: 'GitHub token disconnected',
        description: 'Stored GitHub OAuth credentials were revoked and removed from the server.',
        tone: 'info',
      });
    } catch (err) {
      toast({
        title: 'Disconnect failed',
        description: err instanceof Error ? err.message : 'Could not disconnect GitHub token.',
        tone: 'error',
      });
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-5">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">Settings</h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Manage your GitHub OAuth connection, recommendation preferences, appearance, and environment setup.
        </p>
      </div>

      {/* Data Source & Optional Backend Card */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-semibold">Discovery Data &amp; Backend Status</h2>
          </div>
          <Badge variant={isConfigured ? 'success' : 'neutral'}>
            {isConfigured ? 'Supabase + Public GitHub' : 'Public GitHub API Mode'}
          </Badge>
        </div>

        {!isConfigured ? (
          <div className="space-y-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Committer is running in direct <strong>Public GitHub Discovery</strong> mode: discovery feeds, search,
              README previews, public profiles, and local My Stack collections work out of the box.
            </p>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[#0b0b0e] p-4 font-mono text-xs text-zinc-300 space-y-1.5">
              <p className="text-zinc-400"># Optional: connect Supabase to enable GitHub OAuth starring, catalog ingestion, &amp; cloud sync</p>
              <p>VITE_SUPABASE_URL=https://&lt;project-ref&gt;.supabase.co</p>
              <p>VITE_SUPABASE_ANON_KEY=&lt;your-anon-key&gt;</p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            Connected to <code className="font-mono text-[var(--text-primary)]">{env.supabaseUrl}</code> with public
            GitHub API fallback enabled.
          </p>
        )}
      </Card>

      {/* Appearance & Feed Presentation */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Interface Theme</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Dark mode is the default developer aesthetic; switch anytime.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant={theme === 'dark' ? 'primary' : 'secondary'} onClick={() => setTheme('dark')}>
              <Moon className="h-3.5 w-3.5" />
              Dark
            </Button>
            <Button size="sm" variant={theme === 'light' ? 'primary' : 'secondary'} onClick={() => setTheme('light')}>
              <Sun className="h-3.5 w-3.5" />
              Light
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-[var(--border-subtle)]">
          <div>
            <h2 className="text-sm font-semibold">Default Discovery Presentation</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Choose between rich Editorial cards or high-density Compact browsing.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={defaultMode === 'editorial' ? 'primary' : 'secondary'}
              onClick={() => handleDefaultModeChange('editorial')}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Editorial
            </Button>
            <Button
              size="sm"
              variant={defaultMode === 'compact' ? 'primary' : 'secondary'}
              onClick={() => handleDefaultModeChange('compact')}
            >
              <LayoutList className="h-3.5 w-3.5" />
              Compact
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-[var(--border-subtle)]">
          <div>
            <h2 className="text-sm font-semibold">Installable Web App (PWA)</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {installed
                ? 'Running in installed standalone app mode.'
                : 'Install Committer on desktop, iOS, or Android for fast standalone access.'}
            </p>
          </div>
          {canInstall ? (
            <Button size="sm" variant="primary" onClick={promptInstall}>
              <Download className="h-3.5 w-3.5" />
              Install App
            </Button>
          ) : (
            <Badge variant={installed ? 'success' : 'neutral'}>{installed ? 'Installed' : 'Browser Ready'}</Badge>
          )}
        </div>
      </Card>

      {/* Optional GitHub OAuth Connection */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">GitHub OAuth Authorization (Optional)</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Minimal scopes (<code className="font-mono">read:user user:email</code>) by default;{' '}
              <code className="font-mono">public_repo</code> is requested only when you star repositories on GitHub.
            </p>
          </div>
          {user && (
            <Badge variant={githubConnection.connected ? 'success' : 'warning'}>
              {githubConnection.connected ? 'Token Active' : 'Disconnected'}
            </Badge>
          )}
        </div>

        {!user ? (
          <Button variant="outline" onClick={() => setConnectModalOpen(true)}>
            <Github className="h-4 w-4" />
            Connect GitHub (Optional)
          </Button>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-3 text-xs space-y-1">
              <div>
                <span className="text-[var(--text-muted)]">Account: </span>
                <span className="font-mono text-[var(--text-primary)]">
                  @{githubConnection.github_login || profile?.github_username}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)]">Granted scopes: </span>
                <span className="font-mono text-[var(--text-primary)]">
                  {githubConnection.scopes.length > 0 ? githubConnection.scopes.join(', ') : 'none stored'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {!githubConnection.has_star_scope ? (
                <Button size="sm" variant="primary" onClick={() => signInWithGitHub({ extraScopes: ['public_repo'] })}>
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Enable One-Click GitHub Starring
                </Button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  GitHub starring authorized
                </span>
              )}

              {githubConnection.connected && (
                <Button size="sm" variant="outline" onClick={() => setConfirmDisconnectOpen(true)}>
                  <Unlink className="h-3.5 w-3.5" />
                  Revoke GitHub Token
                </Button>
              )}

              <Button size="sm" variant="ghost" onClick={signOut}>
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Technology Preferences & Feed Controls (Works Anonymous & Signed In) */}
      <Card className="p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold">Preferred Technologies &amp; Topics</h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Customize the tags weighted in your personalized For You discovery feed{user ? '' : ' (stored locally in your browser)'}.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {ONBOARDING_CATEGORIES.map((cat) => {
            const active = selectedTech.includes(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => toggleTech(cat)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium capitalize cursor-pointer transition-colors',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
                )}
              >
                {active && <Check className="h-3 w-3" />}
                {cat}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
          <Button size="sm" variant="ghost" onClick={() => setConfirmResetHiddenOpen(true)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Restore Hidden Repositories
          </Button>
          <Button size="sm" variant="primary" loading={savingPrefs} onClick={handleSaveInterests}>
            Save Preferences
          </Button>
        </div>
      </Card>

      <ConnectGitHubModal
        open={connectModalOpen}
        reason="connect"
        onClose={() => setConnectModalOpen(false)}
      />

      <ConfirmDialog
        open={confirmDisconnectOpen}
        onClose={() => setConfirmDisconnectOpen(false)}
        onConfirm={handleDisconnect}
        title="Revoke GitHub OAuth Token?"
        description="Committer will remove your encrypted GitHub token from the server and revoke upstream access if configured. One-click GitHub starring will require reconnecting."
        confirmLabel="Revoke Token"
      />

      <ConfirmDialog
        open={confirmResetHiddenOpen}
        onClose={() => setConfirmResetHiddenOpen(false)}
        onConfirm={handleResetHidden}
        title="Restore Hidden Repositories?"
        description="This clears your hidden and not-interested dismissals so previously skipped repositories may re-enter your discovery feed."
        confirmLabel="Restore All"
        danger={false}
      />
    </div>
  );
}
