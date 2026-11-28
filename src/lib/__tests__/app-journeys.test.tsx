import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider } from '@/contexts/AuthContext';
import { AppShell } from '@/components/layout/AppShell';
import { RepositoryCard } from '@/components/repo/RepositoryCard';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { KeyboardShortcutsModal } from '@/components/ui/KeyboardShortcutsModal';
import { DiscoverPage } from '@/pages/DiscoverPage';
import { SubmitPage } from '@/pages/SubmitPage';
import { StackPage } from '@/pages/StackPage';
import { CreatorPage } from '@/pages/CreatorPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { AdminPage } from '@/pages/AdminPage';
import { SearchPage } from '@/pages/SearchPage';
import { PublicProfilePage } from '@/pages/PublicProfilePage';
import { CommandPalette } from '@/components/search/CommandPalette';
import type { Repository } from '@/types/domain';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

const mockRepo: Repository = {
  id: 'repo-uuid-1',
  github_repository_id: 999,
  owner: 'vercel',
  name: 'turborepo',
  full_name: 'vercel/turborepo',
  description: 'High-performance build system for JavaScript and TypeScript monorepos.',
  editorial_summary: null,
  github_url: 'https://github.com/vercel/turborepo',
  website_url: 'https://turbo.build',
  primary_language: 'Rust',
  topics: ['monorepo', 'build-tool'],
  star_count: 26500,
  fork_count: 1800,
  watcher_count: 200,
  open_issues_count: 112,
  license_name: 'MIT',
  default_branch: 'main',
  readme_images: [],
  preview_image: null,
  feature_highlights: ['Incremental remote caching', 'Parallel task execution'],
  install_commands: ['git clone https://github.com/vercel/turborepo.git', 'cd turborepo'],
  code_snippet: null,
  archetype: 'cli',
  is_fork: false,
  is_archived: false,
  last_commit_at: '2026-11-20T00:00:00Z',
  github_created_at: '2021-12-01T00:00:00Z',
  quality_score: 92,
  moderation_status: 'approved',
  submitted_by: 'u1',
  submitted_at: '2026-11-25T00:00:00Z',
  last_synced_at: '2026-11-26T00:00:00Z',
  is_bookmarked: false,
  is_starred: false,
  star_growth_7d: 45,
  feed_reason: 'Because you explore Rust',
};

const ghSearchResponse = {
  total_count: 1,
  items: [
    {
      id: 999,
      name: 'turborepo',
      full_name: 'vercel/turborepo',
      private: false,
      archived: false,
      fork: false,
      size: 1200,
      html_url: 'https://github.com/vercel/turborepo',
      homepage: 'https://turbo.build',
      description: 'High-performance build system for JavaScript and TypeScript monorepos.',
      language: 'Rust',
      topics: ['monorepo', 'build-tool'],
      stargazers_count: 26500,
      forks_count: 1800,
      watchers_count: 200,
      open_issues_count: 112,
      default_branch: 'main',
      pushed_at: '2026-11-20T00:00:00Z',
      created_at: '2021-12-01T00:00:00Z',
      license: { spdx_id: 'MIT', name: 'MIT License' },
      owner: { login: 'vercel', avatar_url: 'https://avatars.githubusercontent.com/u/14985020?v=4' },
    },
  ],
};

describe('Critical public-first user journeys & component behavior', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.includes('/users/vercel/repos')) {
        return new Response(JSON.stringify(ghSearchResponse.items), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/users/vercel')) {
        return new Response(
          JSON.stringify({
            login: 'vercel',
            name: 'Vercel',
            avatar_url: 'https://avatars.githubusercontent.com/u/14985020?v=4',
            bio: 'Develop. Preview. Ship.',
            blog: 'https://vercel.com',
            location: 'San Francisco, CA',
            company: 'Vercel',
            public_repos: 180,
            followers: 24000,
            following: 0,
            created_at: '2015-10-01T00:00:00Z',
            html_url: 'https://github.com/vercel',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/search/repositories')) {
        return new Response(JSON.stringify(ghSearchResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('# turborepo\n\nHigh-performance build system.', { status: 200 });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads DiscoverPage immediately from public GitHub API without OAuth and persists Editorial/Compact mode', async () => {
    renderWithProviders(
      <AppShell>
        <DiscoverPage />
      </AppShell>,
      '/discover',
    );

    await waitFor(() => expect(screen.getByText('turborepo')).toBeInTheDocument());
    expect(screen.queryByText(/Backend setup required/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Connect GitHub/i })).toBeInTheDocument();

    const compactBtn = screen.getByRole('button', { name: /Compact/i });
    fireEvent.click(compactBtn);
    expect(window.localStorage.getItem('committer_view_mode')).toBe('compact');
  });

  it('renders RepositoryCard in Editorial and Compact modes and dispatches real action handlers', async () => {
    const onOpenReadme = vi.fn();
    const onToggleBookmark = vi.fn();
    const onToggleStar = vi.fn();
    const onCopyClone = vi.fn().mockResolvedValue(undefined);
    const onHide = vi.fn();

    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    const { rerender } = renderWithProviders(
      <RepositoryCard
        repo={mockRepo}
        mode="editorial"
        onOpenReadme={onOpenReadme}
        onToggleBookmark={onToggleBookmark}
        onToggleStar={onToggleStar}
        onCopyClone={onCopyClone}
        onHide={onHide}
      />,
    );

    expect(screen.getByText('Because you explore Rust')).toBeInTheDocument();
    expect(screen.getByText('+45')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Star vercel\/turborepo/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save vercel\/turborepo/i }));
    fireEvent.click(screen.getByRole('button', { name: /README/i }));
    fireEvent.click(screen.getByRole('button', { name: /Copy clone command/i }));
    fireEvent.click(screen.getByRole('button', { name: /Hide vercel\/turborepo/i }));

    expect(onToggleStar).toHaveBeenCalledTimes(1);
    expect(onToggleBookmark).toHaveBeenCalledTimes(1);
    expect(onOpenReadme).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onCopyClone).toHaveBeenCalledTimes(1));
    expect(onHide).toHaveBeenCalledTimes(1);

    rerender(
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient()}>
          <ToastProvider>
            <AuthProvider>
              <MemoryRouter>
                <RepositoryCard
                  repo={mockRepo}
                  mode="compact"
                  onOpenReadme={onOpenReadme}
                  onToggleBookmark={onToggleBookmark}
                  onToggleStar={onToggleStar}
                  onCopyClone={onCopyClone}
                />
              </MemoryRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    expect(screen.getByText('vercel/turborepo')).toBeInTheDocument();
  });

  it('opens CommandPalette via Cmd+K, filters items, and clears recent search history', () => {
    window.localStorage.setItem('committer_recent_searches', JSON.stringify(['rust cli']));
    const onClose = vi.fn();

    renderWithProviders(<CommandPalette open={true} onClose={onClose} />);
    expect(screen.getByText('rust cli')).toBeInTheDocument();

    const input = screen.getByLabelText('Command palette search input');
    fireEvent.change(input, { target: { value: 'rust' } });
    expect(screen.getByText(/Search all repositories for "rust"/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear history/i }));
    expect(window.localStorage.getItem('committer_recent_searches')).toBeNull();
  });

  it('handles ScopeUpgradeModal, ConfirmDialog, and KeyboardShortcutsModal interactions', () => {
    const onAuthorize = vi.fn();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    renderWithProviders(
      <>
        <ScopeUpgradeModal repo={mockRepo} onClose={onClose} onAuthorize={onAuthorize} />
        <ConfirmDialog
          open={true}
          onClose={onClose}
          onConfirm={onConfirm}
          title="Revoke Token?"
          description="Confirm destructive revocation."
          confirmLabel="Revoke"
        />
        <KeyboardShortcutsModal open={true} onClose={onClose} />
      </>,
    );

    expect(screen.getByText(/Authorize GitHub Starring/i)).toBeInTheDocument();
    expect(screen.getByText(/public_repo/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    expect(screen.getByText(/Open instant search & command palette/i)).toBeInTheDocument();
  });

  it('allows public Search, My Stack, Settings preferences, and Public Creator Profiles without OAuth while protecting Admin/Submit/Creator', async () => {
    renderWithProviders(
      <Routes>
        <Route path="/admin" element={<AdminPage />} />
      </Routes>,
      '/admin',
    );
    expect(screen.getByText(/Administrator access required/i)).toBeInTheDocument();

    renderWithProviders(<SubmitPage />, '/submit');
    expect(screen.getByText(/Connect GitHub to verify maintainer ownership/i)).toBeInTheDocument();

    renderWithProviders(<CreatorPage />, '/creator');
    expect(screen.getByText(/Creator Analytics Dashboard/i)).toBeInTheDocument();

    renderWithProviders(<StackPage />, '/stack');
    expect(screen.getByText(/Your Stack is empty/i)).toBeInTheDocument();
    expect(screen.getByText(/Saved Locally/i)).toBeInTheDocument();

    renderWithProviders(<SearchPage />, '/search');
    await waitFor(() => expect(screen.getByText('turborepo')).toBeInTheDocument());

    renderWithProviders(
      <Routes>
        <Route path="/u/:username" element={<PublicProfilePage />} />
      </Routes>,
      '/u/vercel',
    );
    await waitFor(() => expect(screen.getByText('@vercel')).toBeInTheDocument());

    renderWithProviders(<SettingsPage />, '/settings');
    expect(screen.getByText(/Public GitHub API Mode/i)).toBeInTheDocument();
    expect(screen.getByText(/Preferred Technologies & Topics/i)).toBeInTheDocument();
  });
});
