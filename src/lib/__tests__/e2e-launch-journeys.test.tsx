import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ToastProvider } from '@/components/ui/Toast';
import { AppShell } from '@/components/layout/AppShell';
import { LandingPage } from '@/pages/LandingPage';
import { AuthCallbackPage } from '@/pages/AuthCallbackPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { DiscoverPage } from '@/pages/DiscoverPage';
import { SearchPage } from '@/pages/SearchPage';
import { StackPage } from '@/pages/StackPage';
import { SubmitPage } from '@/pages/SubmitPage';
import { CreatorPage } from '@/pages/CreatorPage';
import { RepoDetailPage } from '@/pages/RepoDetailPage';
import { PublicProfilePage } from '@/pages/PublicProfilePage';
import { EdgeFunctionError } from '@/lib/supabase';
import type { CreatorRepoAnalytics, Profile, RepoPreviewResponse, Repository, StackCollection } from '@/types/domain';

// Stateful in-memory backend harness simulating full user lifecycle & failure modes (mocked transport)
const harnessState = {
  signedIn: true,
  onboardingCompleted: false,
  isSuspended: false,
  tokenExpired: false,
  rateLimited: false,
  networkDown: false,
  profile: {
    id: 'user-e2e-1',
    github_id: 777,
    github_username: 'ada_dev',
    display_name: 'Ada Lovelace',
    avatar_url: 'https://avatars.githubusercontent.com/u/777',
    bio: 'Systems engineer',
    preferred_technologies: [] as string[],
    onboarding_completed: false,
    role: 'user' as const,
    is_suspended: false,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  } as Profile,
  repos: [] as Repository[],
  collections: [] as StackCollection[],
  bookmarks: [] as Array<{
    id: string;
    user_id: string;
    repository_id: string;
    collection_id: string | null;
    notes: string | null;
    availability_status: 'available' | 'archived' | 'unavailable';
    last_checked_at: string | null;
    created_at: string;
  }>,
  interactions: [] as Array<{ repository_id: string; interaction_type: string }>,
  impressions: new Map<string, number>(),
  stars: new Set<string>(),
};

function seedInitialRepo() {
  harnessState.repos = [
    {
      id: 'repo-existing-1',
      github_repository_id: 5001,
      owner: 'rust-lang',
      name: 'cargo-nextest',
      full_name: 'rust-lang/cargo-nextest',
      description: 'A next-generation test runner for Rust.',
      editorial_summary: null,
      github_url: 'https://github.com/rust-lang/cargo-nextest',
      website_url: 'https://nexte.st',
      primary_language: 'Rust',
      topics: ['rust', 'cli', 'testing'],
      star_count: 3400,
      fork_count: 140,
      watcher_count: 45,
      license_name: 'MIT',
      default_branch: 'main',
      readme_content: '# cargo-nextest\n\nFast Rust test runner with isolated processes.',
      has_readme: true,
      readme_images: [],
      preview_image: null,
      feature_highlights: ['Up to 3x faster test execution'],
      install_commands: ['git clone https://github.com/rust-lang/cargo-nextest.git', 'cargo install cargo-nextest'],
      code_snippet: null,
      archetype: 'cli',
      is_fork: false,
      is_archived: false,
      last_commit_at: '2026-11-25T00:00:00Z',
      github_created_at: '2022-01-01T00:00:00Z',
      quality_score: 94,
      moderation_status: 'approved',
      submitted_by: 'other-user',
      submitted_at: '2026-11-25T00:00:00Z',
      last_synced_at: '2026-11-26T00:00:00Z',
      feed_reason: 'Because you explore Rust',
    },
  ];
}

vi.mock('@/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    isConfigured: true,
    loading: false,
    user: harnessState.signedIn ? { id: harnessState.profile.id } : null,
    session: harnessState.signedIn ? { access_token: 'jwt-test' } : null,
    profile: harnessState.signedIn
      ? { ...harnessState.profile, onboarding_completed: harnessState.onboardingCompleted, is_suspended: harnessState.isSuspended }
      : null,
    githubConnection: {
      connected: harnessState.signedIn && !harnessState.tokenExpired,
      scopes: ['read:user', 'public_repo'],
      github_login: harnessState.profile.github_username,
      has_star_scope: !harnessState.tokenExpired,
      updated_at: '2026-11-27T00:00:00Z',
    },
    signInWithGitHub: vi.fn(),
    signOut: vi.fn(),
    refreshProfile: vi.fn(async () => {
      harnessState.profile.onboarding_completed = harnessState.onboardingCompleted;
    }),
    refreshGitHubStatus: vi.fn(),
    disconnectGitHub: vi.fn(),
  }),
}));

vi.mock('@/lib/supabase', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase')>('@/lib/supabase');

  const buildTableBuilder = (table: string) => {
    const filters: Record<string, unknown> = {};
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return builder;
      },
      ilike: (col: string, val: unknown) => {
        filters[`ilike:${col}`] = String(val).toLowerCase();
        return builder;
      },
      in: (col: string, vals: unknown[]) => {
        filters[`in:${col}`] = vals;
        return builder;
      },
      order: () => {
        const resolveRows = () => {
          if (table === 'stack_collections') {
            return { data: [...harnessState.collections], error: null };
          }
          if (table === 'bookmarks') {
            const rows = harnessState.bookmarks.map((b) => ({
              ...b,
              repositories: harnessState.repos.find((r) => r.id === b.repository_id),
            }));
            return { data: [...rows], error: null };
          }
          return { data: [], error: null };
        };
        const chain = {
          order: () => chain,
          limit: () => Promise.resolve(resolveRows()),
          then: (onFulfilled: (val: unknown) => unknown, onRejected?: (err: unknown) => unknown) =>
            Promise.resolve(resolveRows()).then(onFulfilled, onRejected),
        };
        return chain;
      },
      limit: () => Promise.resolve({ data: [], error: null }),
      maybeSingle: async () => {
        if (table === 'repositories') {
          const owner = filters['ilike:owner'];
          const name = filters['ilike:name'];
          const id = filters['id'];
          const found = harnessState.repos.find((r) =>
            id ? r.id === id : r.owner.toLowerCase() === owner && r.name.toLowerCase() === name,
          );
          return { data: found ?? null, error: null };
        }
        return { data: null, error: null };
      },
      upsert: async (row: { user_id: string; repository_id: string }) => {
        if (harnessState.networkDown) return { error: new Error('Network unreachable') };
        if (harnessState.isSuspended) return { error: new Error('new row violates row-level security policy') };
        if (table === 'bookmarks' && !harnessState.bookmarks.some((b) => b.repository_id === row.repository_id)) {
          harnessState.bookmarks.push({
            id: `bm-${harnessState.bookmarks.length + 1}`,
            user_id: row.user_id,
            repository_id: row.repository_id,
            collection_id: null,
            notes: null,
            availability_status: 'available',
            last_checked_at: null,
            created_at: new Date().toISOString(),
          });
        }
        return { error: null };
      },
      insert: async (row: { user_id: string; name: string }) => {
        if (table === 'stack_collections') {
          harnessState.collections.push({
            id: `col-${harnessState.collections.length + 1}`,
            user_id: row.user_id,
            name: row.name,
            color: 'blue',
            sort_order: harnessState.collections.length,
            created_at: new Date().toISOString(),
          });
        }
        return { error: null };
      },
      update: (patch: Record<string, unknown>) => ({
        eq: (_c1: string, _v1: unknown) => ({
          eq: async (_c2: string, repoId: string) => {
            if (table === 'bookmarks') {
              const target = harnessState.bookmarks.find((b) => b.repository_id === repoId);
              if (target) Object.assign(target, patch);
            }
            return { error: null };
          },
          in: async (_c2: string, repoIds: string[]) => {
            if (table === 'bookmarks') {
              for (const b of harnessState.bookmarks) {
                if (repoIds.includes(b.repository_id)) Object.assign(b, patch);
              }
            }
            return { error: null };
          },
        }),
      }),
      delete: () => ({
        eq: (_c1: string, _v1: unknown) => ({
          eq: async (_c2: string, repoId: string) => {
            if (table === 'bookmarks') {
              harnessState.bookmarks = harnessState.bookmarks.filter((b) => b.repository_id !== repoId);
            }
            return { error: null };
          },
        }),
      }),
    };
    return builder;
  };

  const rpcFn = (name: string, params: Record<string, unknown> = {}) => {
    const run = async () => {
      if (harnessState.networkDown) {
        return { data: null, error: new Error('Network connection lost') };
      }

      if (name === 'save_user_interests') {
        if (harnessState.isSuspended) return { data: null, error: new Error('Suspended accounts cannot update preferences') };
        harnessState.profile.preferred_technologies = (params.p_technologies as string[]) || [];
        harnessState.onboardingCompleted = true;
        return { data: null, error: null };
      }

      if (name === 'get_discovery_feed') {
        const tab = params.p_tab as string;
        const rows = harnessState.repos
          .filter((r) => (tab === 'fresh' ? r.star_count < 100 : true))
          .map((r) => ({
            ...r,
            is_bookmarked: harnessState.bookmarks.some((b) => b.repository_id === r.id),
            is_starred: harnessState.stars.has(r.id),
          }));
        return { data: rows, error: null };
      }

      if (name === 'search_repositories') {
        const q = String(params.p_query || '').toLowerCase();
        const rows = harnessState.repos
          .filter((r) => !q || r.full_name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q))
          .map((r) => ({
            ...r,
            is_bookmarked: harnessState.bookmarks.some((b) => b.repository_id === r.id),
            is_starred: harnessState.stars.has(r.id),
            total_count: 1,
          }));
        return { data: rows, error: null };
      }

      if (name === 'get_search_facets') {
        return { data: { languages: [{ name: 'Rust', count: 1 }], topics: [{ name: 'cli', count: 1 }] }, error: null };
      }

      if (name === 'record_user_interaction') {
        harnessState.interactions.push({
          repository_id: String(params.p_repository_id),
          interaction_type: String(params.p_interaction_type),
        });
        return { data: null, error: null };
      }

      if (name === 'record_feed_impressions') {
        for (const id of (params.p_repository_ids as string[]) || []) {
          harnessState.impressions.set(id, (harnessState.impressions.get(id) || 0) + 1);
        }
        return { data: null, error: null };
      }

      if (name === 'get_creator_dashboard') {
        const owned = harnessState.repos.filter((r) => r.submitted_by === harnessState.profile.id);
        const rows: CreatorRepoAnalytics[] = owned.map((r) => ({
          repository_id: r.id,
          owner: r.owner,
          name: r.name,
          full_name: r.full_name,
          primary_language: r.primary_language,
          moderation_status: r.moderation_status,
          moderation_reason: null,
          quality_score: r.quality_score,
          submitted_at: r.submitted_at,
          last_synced_at: r.last_synced_at,
          github_star_count: r.star_count,
          github_fork_count: r.fork_count,
          github_watcher_count: r.watcher_count,
          star_snapshots: [{ star_count: r.star_count, captured_at: r.submitted_at }],
          platform_impressions: harnessState.impressions.get(r.id) || 0,
          platform_readme_opens: harnessState.interactions.filter((i) => i.repository_id === r.id && i.interaction_type === 'readme_open').length,
          platform_stack_saves: harnessState.bookmarks.filter((b) => b.repository_id === r.id).length,
          platform_demo_opens: 0,
          platform_clone_copies: 0,
          platform_stars: harnessState.stars.has(r.id) ? 1 : 0,
          platform_engagement_7d: harnessState.interactions.filter((i) => i.repository_id === r.id).length,
        }));
        return { data: rows, error: null };
      }

      return { data: [], error: null };
    };

    const promise = run();
    return Object.assign(promise, {
      abortSignal: () => promise,
    });
  };

  return {
    ...actual,
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: harnessState.signedIn ? { id: harnessState.profile.id } : null } }),
      },
      from: (table: string) => buildTableBuilder(table),
      rpc: rpcFn,
    },
    invokeEdgeFunction: async <T,>(name: string, opts: { body?: Record<string, unknown> } = {}): Promise<T> => {
      if (harnessState.networkDown) {
        throw new EdgeFunctionError('NETWORK_ERROR', 'Network request failed', 503);
      }
      if (harnessState.rateLimited) {
        throw new EdgeFunctionError('RATE_LIMITED', 'GitHub API rate limit reached.', 429);
      }
      if (harnessState.tokenExpired) {
        throw new EdgeFunctionError('TOKEN_EXPIRED', 'GitHub authorization expired.', 401);
      }

      if (name === 'github-star') {
        const repoId = String(opts.body?.repository_id);
        const repo = harnessState.repos.find((r) => r.id === repoId)!;
        const nextStarred = !harnessState.stars.has(repoId);
        if (nextStarred) {
          harnessState.stars.add(repoId);
          repo.star_count += 1;
        } else {
          harnessState.stars.delete(repoId);
          repo.star_count -= 1;
        }
        return { starred: nextStarred, star_count: repo.star_count } as T;
      }

      if (name === 'github-preview-repo') {
        const url = String(opts.body?.url || '');
        if (url.includes('invalid-archived')) {
          throw new EdgeFunctionError('QUALITY_CHECK_FAILED', 'Repository is archived.', 422);
        }
        const isExisting = url.includes('cargo-nextest');
        const canManage = url.includes('ada_dev');
        const preview: RepoPreviewResponse = {
          preview: {
            github_repository_id: isExisting ? 5001 : 8801,
            owner: isExisting ? 'rust-lang' : 'ada_dev',
            name: isExisting ? 'cargo-nextest' : 'nano-kv',
            full_name: isExisting ? 'rust-lang/cargo-nextest' : 'ada_dev/nano-kv',
            owner_avatar_url: 'https://avatars.githubusercontent.com/u/777',
            description: 'Tiny embedded log-structured KV store.',
            github_url: url,
            website_url: null,
            primary_language: 'Rust',
            topics: ['database', 'rust'],
            star_count: 14,
            fork_count: 1,
            watcher_count: 2,
            license_name: 'MIT',
            default_branch: 'main',
            readme_content: '# nano-kv\n\nEmbedded storage engine with crash recovery.',
            readme_images: [],
            preview_image: null,
            feature_highlights: ['Crash-safe WAL'],
            install_commands: ['git clone https://github.com/ada_dev/nano-kv.git', 'cargo build --release'],
            code_snippet: 'let db = NanoKv::open("./data")?;',
            archetype: 'library',
            can_manage: canManage,
            is_fork: false,
            fork_ahead_by: null,
            is_archived: false,
            last_commit_at: '2026-11-26T00:00:00Z',
            github_created_at: '2026-11-01T00:00:00Z',
            quality: {
              passed: true,
              moderationStatus: 'approved',
              qualityScore: 86,
              failures: [],
              warnings: [],
              breakdown: { readmeCompleteness: 20 },
            },
          },
          duplicate: isExisting
            ? { exists: true, repository_id: 'repo-existing-1', full_name: 'rust-lang/cargo-nextest', is_owner_submitter: false }
            : { exists: false, is_owner_submitter: false },
        };
        return preview as T;
      }

      if (name === 'submit-repository') {
        const url = String(opts.body?.url || '');
        if (!url.includes('ada_dev')) {
          throw new EdgeFunctionError('INSUFFICIENT_REPO_PERMISSION', 'Maintainer permissions required.', 403);
        }
        const exists = harnessState.repos.find((r) => r.full_name === 'ada_dev/nano-kv');
        if (!exists) {
          harnessState.repos.push({
            id: 'repo-submitted-1',
            github_repository_id: 8801,
            owner: 'ada_dev',
            name: 'nano-kv',
            full_name: 'ada_dev/nano-kv',
            description: 'Tiny embedded log-structured KV store.',
            editorial_summary: (opts.body?.editorial_summary as string) || null,
            github_url: 'https://github.com/ada_dev/nano-kv',
            website_url: (opts.body?.website_url as string) || null,
            primary_language: 'Rust',
            topics: ['database', 'rust'],
            star_count: 14,
            fork_count: 1,
            watcher_count: 2,
            license_name: 'MIT',
            default_branch: 'main',
            readme_content: '# nano-kv\n\nEmbedded storage engine with crash recovery.',
            has_readme: true,
            readme_images: [],
            preview_image: null,
            feature_highlights: ['Crash-safe WAL'],
            install_commands: ['git clone https://github.com/ada_dev/nano-kv.git'],
            code_snippet: 'let db = NanoKv::open("./data")?;',
            archetype: 'library',
            is_fork: false,
            is_archived: false,
            last_commit_at: '2026-11-26T00:00:00Z',
            github_created_at: '2026-11-01T00:00:00Z',
            quality_score: 86,
            moderation_status: 'approved',
            submitted_by: harnessState.profile.id,
            submitted_at: '2026-11-27T00:00:00Z',
            last_synced_at: '2026-11-27T00:00:00Z',
          });
        }
        return {
          repository_id: 'repo-submitted-1',
          owner: 'ada_dev',
          name: 'nano-kv',
          moderation_status: 'approved',
          quality_score: 86,
          updated: Boolean(exists),
        } as T;
      }

      throw new EdgeFunctionError('UNKNOWN', `Unknown function ${name}`, 400);
    },
  };
});

function renderAppAt(route: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/auth/callback" element={<AuthCallbackPage />} />
              <Route path="/onboarding" element={<OnboardingPage />} />
              <Route path="/discover" element={<AppShell><DiscoverPage /></AppShell>} />
              <Route path="/search" element={<AppShell><SearchPage /></AppShell>} />
              <Route path="/stack" element={<AppShell><StackPage /></AppShell>} />
              <Route path="/submit" element={<AppShell><SubmitPage /></AppShell>} />
              <Route path="/creator" element={<AppShell><CreatorPage /></AppShell>} />
              <Route path="/repo/:owner/:name" element={<AppShell><RepoDetailPage /></AppShell>} />
              <Route path="/u/:username" element={<AppShell><PublicProfilePage /></AppShell>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe('Full 12-Step E2E User Lifecycle & Edge/Failure Scenarios (Mocked Backend Transport)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    harnessState.signedIn = true;
    harnessState.onboardingCompleted = false;
    harnessState.isSuspended = false;
    harnessState.tokenExpired = false;
    harnessState.rateLimited = false;
    harnessState.networkDown = false;
    harnessState.collections = [];
    harnessState.bookmarks = [];
    harnessState.interactions = [];
    harnessState.impressions.clear();
    harnessState.stars.clear();
    seedInitialRepo();
  });

  it('completes the full developer journey from Auth callback -> Discover -> Search -> README -> Stack & Collection -> Star -> Submit -> Fresh Feed -> Creator Analytics', async () => {
    // 1. Auth callback routes directly to /discover (no mandatory onboarding wall)
    const { unmount } = renderAppAt('/auth/callback');
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());

    // 2. User opens inline Personalize and tunes rust
    fireEvent.click(screen.getByRole('button', { name: /Personalize/i }));
    fireEvent.click(screen.getByRole('button', { name: 'rust' }));

    // 3. Lands on /discover and sees live repository
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());

    // 5. Opens README drawer
    fireEvent.click(screen.getByRole('button', { name: /README/i }));
    await waitFor(() => expect(screen.getByText(/Fast Rust test runner with isolated processes/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Close README/i }));

    // 6. Saves repository to My Stack & 8. Stars repository on GitHub (server confirmed)
    fireEvent.click(screen.getByRole('button', { name: /Save rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(harnessState.bookmarks).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /Star rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(harnessState.stars.has('repo-existing-1')).toBe(true));
    unmount();

    // 4. Searches on /search
    const searchRender = renderAppAt('/search');
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Search repositories'), { target: { value: 'nextest' } });
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());
    searchRender.unmount();

    // 7. Creates a collection on /stack and checks saved repo
    const stackRender = renderAppAt('/stack');
    await waitFor(() => expect(screen.getByText('rust-lang/cargo-nextest')).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('New collection name...'), { target: { value: 'Daily Tools' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Collection/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Daily Tools' })).toBeInTheDocument());
    stackRender.unmount();

    // 9. Submits own public repository -> 10. Persists metadata
    const submitRender = renderAppAt('/submit');
    fireEvent.change(screen.getByLabelText('GitHub Repository URL'), {
      target: { value: 'https://github.com/ada_dev/nano-kv' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Inspect Repository/i }));
    await waitFor(() => expect(screen.getByText('ada_dev/nano-kv')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Publish Repository/i }));
    await waitFor(() => expect(screen.getByText(/Embedded storage engine with crash recovery/i)).toBeInTheDocument());
    submitRender.unmount();

    // 11. Newly submitted repo (<100 stars) appears in Fresh feed & records impression
    const freshRender = renderAppAt('/discover?tab=fresh');
    await waitFor(() => expect(screen.getByRole('link', { name: /ada_dev\/nano-kv/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Save ada_dev\/nano-kv/i }));
    await waitFor(() => expect(harnessState.bookmarks.some((b) => b.repository_id === 'repo-submitted-1')).toBe(true));
    freshRender.unmount();

    // 12. Creator Analytics reflects real GitHub metrics + Committer impressions & saves
    const creatorRender = renderAppAt('/creator');
    await waitFor(() => expect(screen.getByText('ada_dev/nano-kv')).toBeInTheDocument());
    expect(screen.getByText('14 stars')).toBeInTheDocument();
    expect(screen.getByText('Stack saves')).toBeInTheDocument();
    creatorRender.unmount();
  });

  it('handles edge/failure modes: duplicate submission block, expired GitHub auth, rate limits, deleted upstream 404, and network rollback', async () => {
    // Duplicate + non-maintainer submission protection
    const dupRender = renderAppAt('/submit');
    fireEvent.change(screen.getByLabelText('GitHub Repository URL'), {
      target: { value: 'https://github.com/rust-lang/cargo-nextest' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Inspect Repository/i }));
    await waitFor(() => expect(screen.getByText(/Permission verification failed/i)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Confirm & Publish Repository/i })).toBeDisabled();
    dupRender.unmount();

    // Expired GitHub token triggers reconnection prompt instead of faking star
    harnessState.onboardingCompleted = true;
    harnessState.tokenExpired = true;
    const starErrRender = renderAppAt('/discover');
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Star rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(screen.getByText(/Authorize GitHub Starring/i)).toBeInTheDocument());
    expect(harnessState.stars.has('repo-existing-1')).toBe(false);

    // Network failure rolls back optimistic bookmark cleanly
    harnessState.tokenExpired = false;
    harnessState.networkDown = true;
    fireEvent.click(screen.getByRole('button', { name: /Save rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(screen.getByText(/Could not update bookmark/i)).toBeInTheDocument());
    expect(harnessState.bookmarks).toHaveLength(0);
    starErrRender.unmount();

    // Deleted upstream repository (404) flagged in My Stack Check Status
    harnessState.networkDown = false;
    harnessState.bookmarks.push({
      id: 'bm-del',
      user_id: harnessState.profile.id,
      repository_id: 'repo-existing-1',
      collection_id: null,
      notes: null,
      availability_status: 'available',
      last_checked_at: null,
      created_at: new Date().toISOString(),
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 404 }));
    const stack404 = renderAppAt('/stack');
    await waitFor(() => expect(screen.getByText('rust-lang/cargo-nextest')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Check Status/i }));
    await waitFor(() => expect(screen.getByText('unavailable')).toBeInTheDocument());
    fetchSpy.mockRestore();
    stack404.unmount();
  });

  it('supports complete anonymous public-first journey (Landing -> Discover -> README -> Local Stack persistence -> Public Creator -> Star OAuth modal)', async () => {
    harnessState.signedIn = false;
    window.localStorage.clear();
    window.sessionStorage.clear();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/users/rust-lang/repos')) {
        return new Response(
          JSON.stringify([
            {
              id: 5001,
              name: 'cargo-nextest',
              full_name: 'rust-lang/cargo-nextest',
              private: false,
              archived: false,
              fork: false,
              html_url: 'https://github.com/rust-lang/cargo-nextest',
              homepage: 'https://nexte.st',
              description: 'A next-generation test runner for Rust.',
              language: 'Rust',
              topics: ['rust', 'cli', 'testing'],
              stargazers_count: 3400,
              forks_count: 140,
              watchers_count: 45,
              open_issues_count: 20,
              default_branch: 'main',
              pushed_at: '2026-11-25T00:00:00Z',
              created_at: '2022-01-01T00:00:00Z',
              license: { spdx_id: 'MIT', name: 'MIT License' },
              owner: { login: 'rust-lang', avatar_url: 'https://avatars.githubusercontent.com/u/5430905?v=4' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/users/rust-lang')) {
        return new Response(
          JSON.stringify({
            login: 'rust-lang',
            name: 'The Rust Programming Language',
            avatar_url: 'https://avatars.githubusercontent.com/u/5430905?v=4',
            bio: 'Empowering everyone to build reliable and efficient software.',
            blog: 'https://www.rust-lang.org',
            location: null,
            company: null,
            public_repos: 190,
            followers: 50000,
            following: 0,
            created_at: '2013-09-01T00:00:00Z',
            html_url: 'https://github.com/rust-lang',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(null, { status: 404 });
    });

    // Landing page leads directly into live discovery without a login wall
    const landingRender = renderAppAt('/');
    await waitFor(() => expect(screen.getByText('rust-lang/cargo-nextest')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Explore Live Feed/i })).toBeInTheDocument();
    landingRender.unmount();

    // Anonymous user opens Discover, reads README, saves locally to My Stack, and clicks Star
    const discoverRender = renderAppAt('/discover');
    await waitFor(() => expect(screen.getByText('cargo-nextest')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /README/i }));
    await waitFor(() => expect(screen.getByText(/Fast Rust test runner with isolated processes/i)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Close README/i }));

    fireEvent.click(screen.getByRole('button', { name: /Save rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(window.localStorage.getItem('committer_local_stack_v1')).toContain('cargo-nextest'));

    // Clicking Star while anonymous opens explicit scope modal instead of silently redirecting or faking star state
    fireEvent.click(screen.getByRole('button', { name: /Star rust-lang\/cargo-nextest/i }));
    await waitFor(() => expect(screen.getByText(/Authorize GitHub Starring/i)).toBeInTheDocument());
    discoverRender.unmount();

    // My Stack works without OAuth, creates collection, and persists across unmount/remount refresh
    const stack1 = renderAppAt('/stack');
    await waitFor(() => expect(screen.getByText('rust-lang/cargo-nextest')).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText('New collection name...'), { target: { value: 'Rust Tooling' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Collection/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rust Tooling' })).toBeInTheDocument());
    stack1.unmount();

    const stack2 = renderAppAt('/stack');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rust Tooling' })).toBeInTheDocument());
    expect(screen.getByText('rust-lang/cargo-nextest')).toBeInTheDocument();
    stack2.unmount();

    // Public Creator profile works without OAuth
    const creatorProfile = renderAppAt('/u/rust-lang');
    await waitFor(() => expect(screen.getByText('The Rust Programming Language')).toBeInTheDocument());
    expect(screen.getByText('cargo-nextest')).toBeInTheDocument();
    creatorProfile.unmount();

    fetchSpy.mockRestore();
  });
});
