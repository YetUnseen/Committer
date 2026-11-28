import {
  classifyRepoArchetype,
  extractCodeSnippet,
  extractFeatureHighlights,
  extractInstallCommands,
  extractReadmeAssets,
  validatePublicHttpUrl,
} from '@/lib/github-utils';
import { buildAnonymousAffinitySnapshot, loadAnonymousTelemetry } from '@/lib/anonymous-telemetry';
import { getLocalStack, isRepoInLocalStack } from '@/lib/local-stack';
import { scoreAndDiversifyFeed } from '@/lib/recommendations';
import type { FeedTab, PublicCreatorProfile, Repository, SearchFilters } from '@/types/domain';

const CACHE_PREFIX = 'committer_gh_cache_v1:';
const MAX_CACHE_ENTRIES = 35;

export class PublicGitHubRateLimitError extends Error {
  resetAt: string | null;

  constructor(message: string, resetAt: string | null = null) {
    super(message);
    this.name = 'PublicGitHubRateLimitError';
    this.resetAt = resetAt;
  }
}

export interface GitHubRestRepo {
  id: number;
  name: string;
  full_name: string;
  private?: boolean;
  archived: boolean;
  fork: boolean;
  size?: number;
  html_url: string;
  homepage: string | null;
  description: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  forks_count: number;
  watchers_count: number;
  subscribers_count?: number;
  open_issues_count?: number;
  default_branch: string;
  pushed_at: string | null;
  updated_at?: string | null;
  created_at: string;
  license?: { spdx_id?: string; name?: string } | null;
  owner: { login: string; avatar_url: string };
}

export interface GitHubRestUser {
  login: string;
  name: string | null;
  avatar_url: string;
  bio: string | null;
  blog: string | null;
  location: string | null;
  company: string | null;
  public_repos: number;
  followers: number;
  following: number;
  created_at: string | null;
  html_url: string;
}

interface CacheEntry<T> {
  etag: string | null;
  storedAt: number;
  ttlMs: number;
  data: T;
}

function getCacheStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  return window.sessionStorage || window.localStorage || null;
}

function readCache<T>(cacheKey: string): CacheEntry<T> | null {
  const storage = getCacheStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    return JSON.parse(raw) as CacheEntry<T>;
  } catch {
    return null;
  }
}

function writeCache<T>(cacheKey: string, entry: CacheEntry<T>) {
  const storage = getCacheStorage();
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    if (keys.length >= MAX_CACHE_ENTRIES) {
      keys.slice(0, keys.length - MAX_CACHE_ENTRIES + 1).forEach((k) => storage.removeItem(k));
    }
    storage.setItem(`${CACHE_PREFIX}${cacheKey}`, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchGitHubJsonCached<T>(
  path: string,
  options: { ttlMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000;
  const cached = readCache<T>(path);
  const now = Date.now();

  if (cached && now - cached.storedAt < cached.ttlMs) {
    return cached.data;
  }

  const url = path.startsWith('https://') ? path : `https://api.github.com${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (cached?.etag) {
    headers['If-None-Match'] = cached.etag;
  }

  const maxAttempts = 2;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(url, { headers, signal: options.signal });

    if (res.status === 304 && cached) {
      writeCache(path, { ...cached, storedAt: now, ttlMs });
      return cached.data;
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < maxAttempts) {
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      continue;
    }

    if (res.status === 403 || res.status === 429) {
      if (cached) return cached.data;
      const resetHeader = res.headers?.get?.('X-RateLimit-Reset');
      const resetAt = resetHeader ? new Date(Number(resetHeader) * 1000).toISOString() : null;
      throw new PublicGitHubRateLimitError(
        resetAt
          ? `GitHub public API rate limit reached. Resets around ${new Date(resetAt).toLocaleTimeString()}.`
          : 'GitHub public API rate limit reached. Please wait a moment and try again.',
        resetAt,
      );
    }

    if (res.status === 404 || res.status === 451) {
      throw new Error('Repository or user not found on GitHub.');
    }

    if (!res.ok) {
      throw new Error(`GitHub API request failed (${res.status}).`);
    }

    const data = (await res.json()) as T;
    const etag = res.headers?.get?.('ETag') ?? null;
    writeCache(path, { etag, storedAt: now, ttlMs, data });
    return data;
  }

  if (cached) return cached.data;
  throw new Error('GitHub API is temporarily unavailable.');
}

function estimatePublicQualityScore(gh: GitHubRestRepo, readmeContent: string | null): number {
  let score = 45;
  if (gh.description && gh.description.trim().length >= 16) score += 10;
  if (Array.isArray(gh.topics) && gh.topics.length >= 2) score += 10;
  if (gh.license?.spdx_id && gh.license.spdx_id !== 'NOASSERTION') score += 10;
  if (gh.stargazers_count >= 50) score += 8;
  else if (gh.stargazers_count >= 15) score += 4;
  if (readmeContent && readmeContent.length >= 400) score += 15;
  const pushedMs = gh.pushed_at ? new Date(gh.pushed_at).getTime() : 0;
  if (pushedMs && Date.now() - pushedMs <= 45 * 86_400_000) score += 7;
  return Math.min(99, score);
}

export function normalizePublicGitHubRepo(
  gh: GitHubRestRepo,
  readmeContent: string | null = null,
): Repository {
  const owner = gh.owner?.login || gh.full_name.split('/')[0];
  const name = gh.name;
  const defaultBranch = gh.default_branch || 'main';
  const topics = Array.isArray(gh.topics) ? gh.topics.map((t) => t.toLowerCase()) : [];
  const licenseName =
    gh.license?.spdx_id && gh.license.spdx_id !== 'NOASSERTION' ? gh.license.spdx_id : gh.license?.name ?? null;
  const websiteUrl = validatePublicHttpUrl(gh.homepage);
  const lastCommitAt = gh.pushed_at || gh.updated_at || gh.created_at;
  const readmeImages = extractReadmeAssets(readmeContent, owner, name, defaultBranch);

  const normalized: Repository = {
    id: `gh-${gh.id}`,
    github_repository_id: gh.id,
    owner,
    name,
    full_name: gh.full_name || `${owner}/${name}`,
    owner_avatar_url: gh.owner?.avatar_url || `https://github.com/${owner}.png?size=64`,
    description: gh.description,
    editorial_summary: null,
    github_url: gh.html_url || `https://github.com/${owner}/${name}`,
    website_url: websiteUrl,
    primary_language: gh.language,
    topics,
    star_count: gh.stargazers_count ?? 0,
    fork_count: gh.forks_count ?? 0,
    watcher_count: gh.subscribers_count ?? gh.watchers_count ?? 0,
    open_issues_count: gh.open_issues_count ?? 0,
    license_name: licenseName,
    default_branch: defaultBranch,
    readme_content: readmeContent,
    has_readme: Boolean(readmeContent && readmeContent.length > 0),
    readme_images: readmeImages,
    preview_image: readmeImages[0] ?? null,
    feature_highlights: extractFeatureHighlights(readmeContent, gh.description, topics),
    install_commands: extractInstallCommands(readmeContent, owner, name),
    code_snippet: extractCodeSnippet(readmeContent, gh.language, owner, name),
    archetype: classifyRepoArchetype({
      topics,
      description: gh.description,
      websiteUrl,
      primaryLanguage: gh.language,
      readmeContent,
    }),
    ingestion_source: 'github_live',
    is_fork: Boolean(gh.fork),
    is_archived: Boolean(gh.archived),
    last_commit_at: lastCommitAt,
    github_created_at: gh.created_at,
    quality_score: estimatePublicQualityScore(gh, readmeContent),
    moderation_status: 'approved',
    submitted_by: null,
    submitted_at: lastCommitAt || gh.created_at,
    last_synced_at: new Date().toISOString(),
    submitter_username: owner,
    submitter_avatar_url: gh.owner?.avatar_url || `https://github.com/${owner}.png?size=64`,
    is_starred: false,
  };

  normalized.is_bookmarked = isRepoInLocalStack(normalized);
  return normalized;
}

function isoDateDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

const DEFAULT_ECOSYSTEM_QUERIES = [
  'topic:developer-tools stars:150..6000',
  'topic:cli stars:80..4500',
  'topic:self-hosted stars:150..8000',
  'topic:database stars:120..7000',
];

export async function fetchPublicDiscoveryFeed(params: {
  tab: FeedTab;
  language?: string;
  page?: number;
  excludeIds?: string[];
  signal?: AbortSignal;
}): Promise<Repository[]> {
  const { tab, language = '', page = 1, excludeIds = [], signal } = params;
  const langQualifier = language ? ` language:${language}` : '';
  const pushedCutoff = isoDateDaysAgo(90);
  const createdCutoff = isoDateDaysAgo(45);
  const excludeSet = new Set(excludeIds);

  if (tab === 'fresh') {
    const q = `stars:8..99 pushed:>=${pushedCutoff} fork:false archived:false${langQualifier}`;
    const res = await fetchGitHubJsonCached<{ items: GitHubRestRepo[] }>(
      `/search/repositories?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=18&page=${page}`,
      { signal },
    );
    return (res.items || [])
      .map((item) => ({
        ...normalizePublicGitHubRepo(item),
        feed_reason: 'New and worth discovering (<100 stars)',
      }))
      .filter((r) => !excludeSet.has(r.id))
      .slice(0, 12);
  }

  if (tab === 'trending') {
    const q = `created:>=${createdCutoff} stars:>=25 fork:false archived:false${langQualifier}`;
    const res = await fetchGitHubJsonCached<{ items: GitHubRestRepo[] }>(
      `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=18&page=${page}`,
      { signal },
    );
    return (res.items || [])
      .map((item) => ({
        ...normalizePublicGitHubRepo(item),
        feed_reason: item.topics?.[0] ? `Popular in ${item.topics[0]}` : 'Recently gaining traction',
      }))
      .filter((r) => !excludeSet.has(r.id))
      .slice(0, 12);
  }

  // 'for_you': blend personalized query slice (or rotating diverse ecosystem query) + fresh exploration slice
  const telemetry = loadAnonymousTelemetry();
  const topLang = Object.entries(telemetry.languages)
    .filter(([, entry]) => entry.score > 0.5)
    .sort((a, b) => b[1].score - a[1].score)[0]?.[0];
  const topTopic = Object.entries(telemetry.topics)
    .filter(([, entry]) => entry.score > 0.5)
    .sort((a, b) => b[1].score - a[1].score)[0]?.[0];

  let mainSliceBase: string;
  if (language) {
    mainSliceBase = `language:${language} stars:50..12000`;
  } else if (topLang && topTopic && topLang !== topTopic) {
    mainSliceBase = `language:${topLang} topic:${topTopic} stars:20..15000`;
  } else if (topLang) {
    mainSliceBase = `language:${topLang} stars:40..15000`;
  } else if (topTopic) {
    mainSliceBase = `topic:${topTopic} stars:40..15000`;
  } else {
    mainSliceBase = DEFAULT_ECOSYSTEM_QUERIES[(page - 1) % DEFAULT_ECOSYSTEM_QUERIES.length];
  }

  const mainQuery = `${mainSliceBase} pushed:>=${pushedCutoff} fork:false archived:false`;
  const freshQuery = `stars:10..99 pushed:>=${pushedCutoff} fork:false archived:false${langQualifier}`;

  const [mainRes, freshRes] = await Promise.all([
    fetchGitHubJsonCached<{ items: GitHubRestRepo[] }>(
      `/search/repositories?q=${encodeURIComponent(mainQuery)}&sort=stars&order=desc&per_page=14&page=${page}`,
      { signal },
    ),
    fetchGitHubJsonCached<{ items: GitHubRestRepo[] }>(
      `/search/repositories?q=${encodeURIComponent(freshQuery)}&sort=updated&order=desc&per_page=6&page=${page}`,
      { signal },
    ).catch(() => ({ items: [] as GitHubRestRepo[] })),
  ]);

  const seen = new Set<string>();
  const combined: Repository[] = [];
  for (const item of [...(mainRes.items || []), ...(freshRes.items || [])]) {
    if (item.private || item.archived) continue;
    const repo = normalizePublicGitHubRepo(item);
    if (excludeSet.has(repo.id) || seen.has(repo.id)) continue;
    seen.add(repo.id);
    combined.push(repo);
  }

  const affinity = buildAnonymousAffinitySnapshot(getLocalStack());
  return scoreAndDiversifyFeed(combined, affinity)
    .map((scored) => scored.repo)
    .slice(0, 12);
}

export async function searchPublicGitHubRepositories(
  filters: SearchFilters,
  signal?: AbortSignal,
): Promise<{ repos: Repository[]; totalCount: number }> {
  const parts: string[] = [];
  const rawQuery = filters.query.trim();
  const ownerFromAt = rawQuery.startsWith('@') ? rawQuery.slice(1).trim() : null;

  if (rawQuery && !ownerFromAt) {
    parts.push(rawQuery);
  }
  const ownerFilter = (filters.owner || ownerFromAt || '').trim();
  if (ownerFilter) {
    parts.push(`user:${ownerFilter}`);
  }
  if (filters.language) {
    parts.push(`language:${filters.language}`);
  }
  if (filters.topic.trim()) {
    parts.push(`topic:${filters.topic.trim().toLowerCase()}`);
  }

  const minStars = filters.minStars ? Number(filters.minStars) : null;
  const maxStars = filters.maxStars ? Number(filters.maxStars) : null;
  if (minStars !== null && maxStars !== null) {
    parts.push(`stars:${minStars}..${maxStars}`);
  } else if (minStars !== null) {
    parts.push(`stars:>=${minStars}`);
  } else if (maxStars !== null) {
    parts.push(`stars:<=${maxStars}`);
  }

  const activityDays =
    filters.updatedWithinDays
      ? Number(filters.updatedWithinDays)
      : filters.activityLevel === 'active_week'
        ? 7
        : filters.activityLevel === 'active_month'
          ? 30
          : filters.activityLevel === 'active_quarter'
            ? 90
            : null;
  if (activityDays) {
    parts.push(`pushed:>=${isoDateDaysAgo(activityDays)}`);
  }

  if (filters.submittedWithinDays) {
    parts.push(`created:>=${isoDateDaysAgo(Number(filters.submittedWithinDays))}`);
  }

  if (parts.length === 0) {
    parts.push(`stars:>=100 pushed:>=${isoDateDaysAgo(90)}`);
  }

  parts.push('fork:false', 'archived:false');

  const sortParam =
    filters.sort === 'stars' || filters.sort === 'quality'
      ? '&sort=stars&order=desc'
      : filters.sort === 'updated' || filters.sort === 'newest'
        ? '&sort=updated&order=desc'
        : '';

  const q = parts.join(' ');
  const res = await fetchGitHubJsonCached<{ total_count: number; items: GitHubRestRepo[] }>(
    `/search/repositories?q=${encodeURIComponent(q)}${sortParam}&per_page=24`,
    { signal },
  );

  let repos = (res.items || []).map((item) => normalizePublicGitHubRepo(item));
  if (filters.hasDemo) {
    repos = repos.filter((r) => Boolean(r.website_url));
  }
  if (filters.sort === 'quality') {
    repos = [...repos].sort((a, b) => b.quality_score - a.quality_score);
  }

  return {
    repos,
    totalCount: Math.min(res.total_count ?? repos.length, 1000),
  };
}

export async function fetchPublicRepoReadme(
  owner: string,
  name: string,
  defaultBranch = 'main',
  signal?: AbortSignal,
): Promise<string | null> {
  const cacheKey = `readme:${owner}/${name}@${defaultBranch}`.toLowerCase();
  const cached = readCache<string>(cacheKey);
  if (cached && Date.now() - cached.storedAt < cached.ttlMs) {
    return cached.data;
  }

  try {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(defaultBranch)}/README.md`;
    const rawRes = await fetch(rawUrl, { signal });
    if (rawRes.ok) {
      const md = (await rawRes.text()).slice(0, 180_000);
      if (md.trim().length > 0) {
        writeCache(cacheKey, { etag: null, storedAt: Date.now(), ttlMs: 15 * 60 * 1000, data: md });
        return md;
      }
    }
  } catch {
    // Fall back to GitHub REST API /readme
  }

  try {
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/readme`;
    const res = await fetch(apiUrl, {
      headers: { Accept: 'application/vnd.github.raw+json' },
      signal,
    });
    if (res.ok) {
      const md = (await res.text()).slice(0, 180_000);
      writeCache(cacheKey, {
        etag: res.headers?.get?.('ETag') ?? null,
        storedAt: Date.now(),
        ttlMs: 15 * 60 * 1000,
        data: md,
      });
      return md;
    }
  } catch {
    return null;
  }

  return null;
}

export async function fetchPublicRepoDetail(
  owner: string,
  name: string,
  signal?: AbortSignal,
): Promise<Repository | null> {
  const gh = await fetchGitHubJsonCached<GitHubRestRepo>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
    { ttlMs: 5 * 60 * 1000, signal },
  );
  if (!gh || gh.private) return null;

  const readme = await fetchPublicRepoReadme(gh.owner.login, gh.name, gh.default_branch || 'main', signal);
  return normalizePublicGitHubRepo(gh, readme);
}

export async function fetchPublicRelatedRepositories(
  repo: Pick<Repository, 'id' | 'owner' | 'primary_language' | 'topics'>,
  limit = 4,
  signal?: AbortSignal,
): Promise<Repository[]> {
  const clauses: string[] = [];
  if (repo.primary_language) clauses.push(`language:${repo.primary_language}`);
  if (repo.topics && repo.topics[0]) clauses.push(`topic:${repo.topics[0]}`);
  if (clauses.length === 0) clauses.push(`user:${repo.owner}`);

  const q = `${clauses.join(' ')} stars:>=20 fork:false archived:false`;
  try {
    const res = await fetchGitHubJsonCached<{ items: GitHubRestRepo[] }>(
      `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${limit + 4}`,
      { ttlMs: 10 * 60 * 1000, signal },
    );
    return (res.items || [])
      .map((item) => normalizePublicGitHubRepo(item))
      .filter((r) => r.id !== repo.id)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function fetchPublicCreatorProfile(
  username: string,
  signal?: AbortSignal,
): Promise<{ profile: PublicCreatorProfile; repositories: Repository[] } | null> {
  const cleanUser = username.trim();
  if (!cleanUser) return null;

  const [user, repos] = await Promise.all([
    fetchGitHubJsonCached<GitHubRestUser>(`/users/${encodeURIComponent(cleanUser)}`, {
      ttlMs: 10 * 60 * 1000,
      signal,
    }),
    fetchGitHubJsonCached<GitHubRestRepo[]>(
      `/users/${encodeURIComponent(cleanUser)}/repos?sort=updated&per_page=24&type=owner`,
      { ttlMs: 10 * 60 * 1000, signal },
    ),
  ]);

  const normalizedRepos = (Array.isArray(repos) ? repos : [])
    .filter((r) => !r.private && !r.archived)
    .map((r) => normalizePublicGitHubRepo(r));

  const profile: PublicCreatorProfile = {
    username: user.login,
    display_name: user.name,
    avatar_url: user.avatar_url || `https://github.com/${user.login}.png?size=128`,
    bio: user.bio,
    blog: validatePublicHttpUrl(user.blog),
    location: user.location,
    company: user.company,
    public_repos_count: user.public_repos ?? normalizedRepos.length,
    followers_count: user.followers ?? 0,
    following_count: user.following ?? 0,
    created_at: user.created_at,
    github_url: user.html_url || `https://github.com/${user.login}`,
  };

  return { profile, repositories: normalizedRepos };
}
