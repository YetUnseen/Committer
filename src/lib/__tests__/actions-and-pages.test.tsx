import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ToastProvider } from '@/components/ui/Toast';
import { AuthProvider } from '@/contexts/AuthContext';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { RepoDetailPage } from '@/pages/RepoDetailPage';
import { useRepoActions } from '@/hooks/useRepoActions';
import type { Repository } from '@/types/domain';

const mockSupabaseRpc = vi.fn();
const mockSupabaseFrom = vi.fn();
const mockInvokeEdge = vi.fn();

vi.mock('@/contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('@/contexts/AuthContext')>('@/contexts/AuthContext');
  return {
    ...actual,
    useAuth: () => ({
      isConfigured: true,
      loading: false,
      user: { id: 'user-123' },
      session: { access_token: 'tok' },
      profile: {
        id: 'user-123',
        github_id: 42,
        github_username: 'octocat',
        display_name: 'Octocat',
        avatar_url: null,
        bio: 'Maintainer',
        preferred_technologies: ['rust'],
        onboarding_completed: true,
        role: 'user',
        is_suspended: false,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      githubConnection: { connected: true, scopes: ['read:user'], github_login: 'octocat', has_star_scope: false, updated_at: null },
      signInWithGitHub: vi.fn(),
      signOut: vi.fn(),
      refreshProfile: vi.fn(),
      refreshGitHubStatus: vi.fn(),
      disconnectGitHub: vi.fn(),
    }),
  };
});

vi.mock('@/lib/supabase', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase')>('@/lib/supabase');
  return {
    ...actual,
    supabase: {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-123' } } }),
        onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      },
      rpc: (...args: unknown[]) => mockSupabaseRpc(...args),
      from: (...args: unknown[]) => mockSupabaseFrom(...args),
    },
    invokeEdgeFunction: (...args: unknown[]) => mockInvokeEdge(...args),
  };
});

const baseRepo: Repository = {
  id: 'repo-1',
  github_repository_id: 1001,
  owner: 'acme',
  name: 'hypercli',
  full_name: 'acme/hypercli',
  description: 'Fast CLI',
  editorial_summary: null,
  github_url: 'https://github.com/acme/hypercli',
  website_url: null,
  primary_language: 'Rust',
  topics: ['cli'],
  star_count: 120,
  fork_count: 10,
  watcher_count: 5,
  license_name: 'MIT',
  default_branch: 'main',
  readme_images: [],
  preview_image: null,
  feature_highlights: [],
  install_commands: [],
  code_snippet: null,
  is_fork: false,
  is_archived: false,
  last_commit_at: '2026-11-20T00:00:00Z',
  github_created_at: '2026-01-01T00:00:00Z',
  quality_score: 85,
  moderation_status: 'approved',
  submitted_by: 'user-123',
  submitted_at: '2026-11-22T00:00:00Z',
  last_synced_at: '2026-11-22T00:00:00Z',
  is_bookmarked: false,
  is_starred: false,
};

describe('Optimistic mutations, GitHub star authorization, and pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
    mockSupabaseRpc.mockResolvedValue({ data: null, error: null });
    mockSupabaseFrom.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      ilike: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [] }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      upsert: vi.fn().mockResolvedValue({ error: null }),
      delete: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      }),
    });
  });

  it('performs optimistic bookmark update and rolls back cleanly if Supabase rejects', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123'], {
      pageParams: [{ offset: 0, excludeIds: [] }],
      pages: [[baseRepo]],
    });

    mockSupabaseFrom.mockReturnValue({
      upsert: vi.fn().mockResolvedValue({ error: new Error('RLS denied') }),
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(() => useRepoActions(), { wrapper });

    await act(async () => {
      await result.current.toggleBookmark(baseRepo);
    });

    const afterRollback = qc.getQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123']);
    expect(afterRollback?.pages[0][0].is_bookmarked).toBe(false);
  });

  it('never fakes GitHub star state and opens ScopeUpgradeModal on INSUFFICIENT_SCOPE', async () => {
    const { EdgeFunctionError } = await import('@/lib/supabase');
    mockInvokeEdge.mockRejectedValueOnce(new EdgeFunctionError('INSUFFICIENT_SCOPE', 'Need public_repo', 403));

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123'], {
      pageParams: [{ offset: 0, excludeIds: [] }],
      pages: [[baseRepo]],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(() => useRepoActions(), { wrapper });

    await act(async () => {
      await result.current.toggleGitHubStar(baseRepo);
    });

    const feed = qc.getQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123']);
    expect(feed?.pages[0][0].is_starred).toBe(false);
    expect(result.current.scopePromptRepo?.id).toBe('repo-1');
  });

  it('updates star count and state only after GitHub API confirms success', async () => {
    mockInvokeEdge.mockResolvedValueOnce({ starred: true, star_count: 121 });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123'], {
      pageParams: [{ offset: 0, excludeIds: [] }],
      pages: [[baseRepo]],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    );

    const { result } = renderHook(() => useRepoActions(), { wrapper });

    await act(async () => {
      await result.current.toggleGitHubStar(baseRepo);
    });

    const feed = qc.getQueryData<InfiniteData<Repository[]>>(['feed', 'for_you', '', 'user-123']);
    expect(feed?.pages[0][0].is_starred).toBe(true);
    expect(feed?.pages[0][0].star_count).toBe(121);
  });

  it('renders OnboardingPage, ProfilePage, RepoDetailPage not-found, and ErrorBoundary fallback cleanly', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <ThemeProvider>
        <QueryClientProvider client={qc}>
          <ToastProvider>
            <AuthProvider>
              <MemoryRouter initialEntries={['/onboarding']}>
                <Routes>
                  <Route path="/onboarding" element={<OnboardingPage />} />
                  <Route path="/discover" element={<div>Discover Landed</div>} />
                </Routes>
              </MemoryRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'rust' }));
    fireEvent.click(screen.getByRole('button', { name: /Continue to Feed/i }));
    await waitFor(() => expect(mockSupabaseRpc).toHaveBeenCalledWith('save_user_interests', expect.any(Object)));

    render(
      <ThemeProvider>
        <QueryClientProvider client={qc}>
          <ToastProvider>
            <AuthProvider>
              <MemoryRouter initialEntries={['/profile']}>
                <ProfilePage />
              </MemoryRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    expect(screen.getByText('Octocat')).toBeInTheDocument();

    render(
      <ThemeProvider>
        <QueryClientProvider client={qc}>
          <ToastProvider>
            <MemoryRouter initialEntries={['/repo/missing/repo']}>
              <Routes>
                <Route path="/repo/:owner/:name" element={<RepoDetailPage />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByText(/Repository not found/i)).toBeInTheDocument());

    const Thrower = () => {
      throw new Error('Test boom');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Thrower />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Something went wrong/i)).toBeInTheDocument();
    expect(screen.getByText('Test boom')).toBeInTheDocument();
    spy.mockRestore();
  });
});
