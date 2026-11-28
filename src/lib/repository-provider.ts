import { buildAnonymousAffinitySnapshot, isRepoDismissedAnonymously } from '@/lib/anonymous-telemetry';
import { getLocalStack, isRepoInLocalStack } from '@/lib/local-stack';
import {
  fetchPublicCreatorProfile,
  fetchPublicDiscoveryFeed,
  fetchPublicRelatedRepositories,
  fetchPublicRepoDetail,
  fetchPublicRepoReadme,
  searchPublicGitHubRepositories,
} from '@/lib/public-github';
import { scoreAndDiversifyFeed } from '@/lib/recommendations';
import { supabase } from '@/lib/supabase';
import type { FeedTab, PublicCreatorProfile, Repository, SearchFilters } from '@/types/domain';

function overlayAnonymousClientState(repos: Repository[]): Repository[] {
  return repos
    .filter((r) => !isRepoDismissedAnonymously(r.id))
    .map((r) => ({
      ...r,
      owner_avatar_url: r.owner_avatar_url || `https://github.com/${r.owner}.png?size=64`,
      is_bookmarked: Boolean(r.is_bookmarked || isRepoInLocalStack(r)),
    }));
}

export async function getDiscoveryFeedPage(params: {
  tab: FeedTab;
  language: string;
  pageNumber: number;
  offset: number;
  excludeIds: string[];
  userId: string | null;
  limit?: number;
  signal?: AbortSignal;
}): Promise<Repository[]> {
  const { tab, language, pageNumber, offset, excludeIds, userId, limit = 12, signal } = params;

  if (supabase) {
    try {
      const uuidExcludes = excludeIds.filter((id) => !id.startsWith('gh-'));
      const { data, error } = await supabase.rpc('get_discovery_feed', {
        p_tab: tab,
        p_limit: limit,
        p_offset: offset,
        p_exclude_ids: uuidExcludes,
        p_language: language || null,
      });

      if (!error && Array.isArray(data) && data.length > 0) {
        const rows = data as Repository[];
        if (!userId) {
          const overlaid = overlayAnonymousClientState(rows);
          if (tab === 'for_you') {
            const affinity = buildAnonymousAffinitySnapshot(getLocalStack());
            return scoreAndDiversifyFeed(overlaid, affinity).map((s) => s.repo);
          }
          return overlaid;
        }
        return rows.map((r) => ({
          ...r,
          is_bookmarked: Boolean(r.is_bookmarked || isRepoInLocalStack(r)),
        }));
      }
    } catch {
      // Fall back to public GitHub API when Supabase catalog is empty or unavailable
    }
  }

  return fetchPublicDiscoveryFeed({
    tab,
    language,
    page: pageNumber,
    excludeIds,
    signal,
  });
}

export async function searchCatalogRepositories(params: {
  filters: SearchFilters;
  userId: string | null;
  signal?: AbortSignal;
}): Promise<{ repos: Repository[]; totalCount: number }> {
  const { filters, userId, signal } = params;

  if (supabase) {
    try {
      const trimmed = filters.query.trim();
      const ownerFromAt = trimmed.startsWith('@') ? trimmed.slice(1) : null;
      const rpcCall = supabase.rpc('search_repositories', {
        p_query: ownerFromAt ? null : trimmed || null,
        p_language: filters.language || null,
        p_topic: filters.topic || null,
        p_owner: filters.owner || ownerFromAt || null,
        p_min_stars: filters.minStars ? Number(filters.minStars) : null,
        p_max_stars: filters.maxStars ? Number(filters.maxStars) : null,
        p_submitted_within_days: filters.submittedWithinDays ? Number(filters.submittedWithinDays) : null,
        p_updated_within_days: filters.updatedWithinDays ? Number(filters.updatedWithinDays) : null,
        p_has_demo: filters.hasDemo ? true : null,
        p_activity_level: filters.activityLevel || null,
        p_sort: filters.sort,
        p_limit: 24,
        p_offset: 0,
      });

      const { data, error } = signal && 'abortSignal' in rpcCall
        ? await rpcCall.abortSignal(signal)
        : await rpcCall;

      if (!error && Array.isArray(data) && data.length > 0) {
        const rows = data as Array<Repository & { total_count?: number }>;
        const totalCount = rows[0]?.total_count ?? rows.length;
        return {
          repos: userId
            ? rows.map((r) => ({ ...r, is_bookmarked: Boolean(r.is_bookmarked || isRepoInLocalStack(r)) }))
            : overlayAnonymousClientState(rows),
          totalCount,
        };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Fall back to GitHub REST Search API
    }
  }

  return searchPublicGitHubRepositories(filters, signal);
}

export async function getRepositoryDetail(
  owner: string,
  name: string,
  userId: string | null,
  signal?: AbortSignal,
): Promise<Repository | null> {
  if (supabase) {
    try {
      const { data: repoData, error } = await supabase
        .from('repositories')
        .select('*')
        .ilike('owner', owner)
        .ilike('name', name)
        .maybeSingle();

      if (!error && repoData) {
        let is_bookmarked = isRepoInLocalStack(repoData as Repository);
        let is_starred = false;

        if (userId) {
          const [{ data: bm }, { data: st }] = await Promise.all([
            supabase.from('bookmarks').select('id').eq('user_id', userId).eq('repository_id', repoData.id).maybeSingle(),
            supabase.from('repository_stars').select('id').eq('user_id', userId).eq('repository_id', repoData.id).maybeSingle(),
          ]);
          is_bookmarked = Boolean(bm) || is_bookmarked;
          is_starred = Boolean(st);
        }

        return { ...(repoData as Repository), is_bookmarked, is_starred };
      }
    } catch {
      // Fall back to GitHub public repo endpoint
    }
  }

  try {
    return await fetchPublicRepoDetail(owner, name, signal);
  } catch {
    return null;
  }
}

export async function getRepositoryReadme(repo: Repository, signal?: AbortSignal): Promise<string | null> {
  if (repo.readme_content) return repo.readme_content;

  if (supabase && !repo.id.startsWith('gh-')) {
    try {
      const { data } = await supabase
        .from('repositories')
        .select('readme_content')
        .eq('id', repo.id)
        .maybeSingle();
      if (data?.readme_content) return data.readme_content as string;
    } catch {
      // Fall back to GitHub raw/API
    }
  }

  return fetchPublicRepoReadme(repo.owner, repo.name, repo.default_branch || 'main', signal);
}

export async function getRelatedCatalogRepositories(
  repo: Repository,
  limit = 4,
  signal?: AbortSignal,
): Promise<Repository[]> {
  if (supabase && !repo.id.startsWith('gh-')) {
    try {
      const { data } = await supabase.rpc('get_related_repositories', {
        p_repository_id: repo.id,
        p_limit: limit,
      });
      if (Array.isArray(data) && data.length > 0) {
        return overlayAnonymousClientState(data as Repository[]);
      }
    } catch {
      // Fall back to public GitHub related query
    }
  }

  return fetchPublicRelatedRepositories(repo, limit, signal);
}

export async function getPublicCreatorData(
  username: string,
  signal?: AbortSignal,
): Promise<{ profile: PublicCreatorProfile; repositories: Repository[] } | null> {
  let supabaseRepos: Repository[] = [];
  let supabaseProfile: {
    github_username: string;
    display_name: string | null;
    avatar_url: string | null;
    bio: string | null;
    preferred_technologies: string[] | null;
    created_at: string | null;
  } | null = null;

  if (supabase) {
    try {
      const [{ data: profileRow }, { data: repoRows }] = await Promise.all([
        supabase
          .from('profiles')
          .select('github_username, display_name, avatar_url, bio, preferred_technologies, created_at')
          .ilike('github_username', username)
          .maybeSingle(),
        supabase
          .from('repositories')
          .select('*')
          .eq('moderation_status', 'approved')
          .ilike('owner', username)
          .order('star_count', { ascending: false })
          .limit(24),
      ]);
      if (profileRow) supabaseProfile = profileRow;
      if (Array.isArray(repoRows)) supabaseRepos = overlayAnonymousClientState(repoRows as Repository[]);
    } catch {
      // Fall back to live GitHub user API
    }
  }

  const githubData = await fetchPublicCreatorProfile(username, signal).catch(() => null);
  if (!githubData && !supabaseProfile && supabaseRepos.length === 0) {
    return null;
  }

  if (githubData) {
    const mergedByFullName = new Map<string, Repository>();
    for (const r of supabaseRepos) mergedByFullName.set(r.full_name.toLowerCase(), r);
    for (const r of githubData.repositories) {
      if (!mergedByFullName.has(r.full_name.toLowerCase())) {
        mergedByFullName.set(r.full_name.toLowerCase(), r);
      }
    }
    return {
      profile: {
        ...githubData.profile,
        preferred_technologies: supabaseProfile?.preferred_technologies || undefined,
      },
      repositories: Array.from(mergedByFullName.values()),
    };
  }

  return {
    profile: {
      username: supabaseProfile?.github_username || username,
      display_name: supabaseProfile?.display_name || null,
      avatar_url: supabaseProfile?.avatar_url || `https://github.com/${username}.png?size=128`,
      bio: supabaseProfile?.bio || null,
      blog: null,
      location: null,
      company: null,
      public_repos_count: supabaseRepos.length,
      followers_count: 0,
      following_count: 0,
      created_at: supabaseProfile?.created_at || null,
      github_url: `https://github.com/${username}`,
      preferred_technologies: supabaseProfile?.preferred_technologies || undefined,
    },
    repositories: supabaseRepos,
  };
}
