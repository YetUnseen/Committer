import {
  classifyRepoArchetype,
  evaluateRepositoryQuality,
  extractCodeSnippet,
  extractFeatureHighlights,
  extractInstallCommands,
  extractReadmeAssets,
  validatePublicHttpUrl,
} from './repo-logic.ts';

export interface IngestionSlice {
  key: string;
  label: string;
  query: string;
  sort: 'stars' | 'updated';
  perPage: number;
}

export interface GitHubSearchRepoItem {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  archived: boolean;
  fork: boolean;
  size: number;
  html_url: string;
  homepage: string | null;
  description: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  forks_count: number;
  watchers_count: number;
  open_issues_count?: number;
  default_branch: string;
  pushed_at: string | null;
  updated_at?: string | null;
  created_at: string;
  license?: { spdx_id?: string; name?: string } | null;
  owner: { login: string; avatar_url: string };
}

function isoDateDaysAgo(now: Date, days: number): string {
  const copy = new Date(now.getTime() - days * 86_400_000);
  return copy.toISOString().slice(0, 10);
}

/**
 * Builds a multi-slice GitHub Search rotation covering different languages,
 * topics, star tiers (including <100 stars for Fresh), and creation dates.
 */
export function buildIngestionSlices(now = new Date()): IngestionSlice[] {
  const pushedRecent = isoDateDaysAgo(now, 90);
  const createdRecent = isoDateDaysAgo(now, 45);
  const createdQuarter = isoDateDaysAgo(now, 120);

  return [
    {
      key: 'fresh-rust',
      label: 'Fresh Rust (<100 stars)',
      query: `language:Rust stars:12..99 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 10,
    },
    {
      key: 'fresh-typescript',
      label: 'Fresh TypeScript (<100 stars)',
      query: `language:TypeScript stars:12..99 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 10,
    },
    {
      key: 'fresh-go',
      label: 'Fresh Go (<100 stars)',
      query: `language:Go stars:10..99 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 10,
    },
    {
      key: 'fresh-python',
      label: 'Fresh Python (<100 stars)',
      query: `language:Python stars:12..99 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 10,
    },
    {
      key: 'emerging-systems',
      label: 'Emerging Systems (C / Zig / Rust)',
      query: `language:Zig language:Rust stars:100..2500 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'stars',
      perPage: 12,
    },
    {
      key: 'emerging-web',
      label: 'Emerging TypeScript & JS Tools',
      query: `language:TypeScript stars:100..2500 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'stars',
      perPage: 12,
    },
    {
      key: 'topic-cli',
      label: 'CLI Utilities',
      query: `topic:cli stars:40..4000 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 12,
    },
    {
      key: 'topic-devtools',
      label: 'Developer Tools',
      query: `topic:developer-tools stars:50..5000 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'stars',
      perPage: 12,
    },
    {
      key: 'topic-self-hosted',
      label: 'Self-Hosted Infrastructure',
      query: `topic:self-hosted stars:80..8000 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'stars',
      perPage: 12,
    },
    {
      key: 'topic-database',
      label: 'Databases & Storage Engines',
      query: `topic:database stars:80..8000 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'stars',
      perPage: 10,
    },
    {
      key: 'topic-security',
      label: 'Security & AppSec Tooling',
      query: `topic:security stars:50..5000 pushed:>=${pushedRecent} fork:false archived:false`,
      sort: 'updated',
      perPage: 10,
    },
    {
      key: 'recent-created-velocity',
      label: 'Newly Created Velocity (45d)',
      query: `created:>=${createdRecent} stars:>=35 fork:false archived:false`,
      sort: 'stars',
      perPage: 12,
    },
    {
      key: 'recent-quarter-c-cpp',
      label: 'Recent C/C++ Releases',
      query: `language:C++ created:>=${createdQuarter} stars:>=25 fork:false archived:false`,
      sort: 'stars',
      perPage: 10,
    },
  ];
}

/**
 * Selects the least-recently-executed ingestion slices so every scheduled run
 * rotates across languages, topics, star tiers, and creation windows.
 */
export function pickNextIngestionSlices(
  recentSliceKeys: string[],
  count = 2,
  now = new Date(),
): IngestionSlice[] {
  const all = buildIngestionSlices(now);
  const lastSeenIndex = new Map<string, number>();

  recentSliceKeys.forEach((key, idx) => {
    if (!lastSeenIndex.has(key)) {
      lastSeenIndex.set(key, idx);
    }
  });

  const sorted = [...all].sort((a, b) => {
    const idxA = lastSeenIndex.get(a.key);
    const idxB = lastSeenIndex.get(b.key);
    if (idxA === undefined && idxB === undefined) return 0;
    if (idxA === undefined) return -1;
    if (idxB === undefined) return 1;
    return idxB - idxA;
  });

  return sorted.slice(0, Math.max(1, Math.min(count, all.length)));
}

export function normalizeIngestedRepoPayload(
  gh: GitHubSearchRepoItem,
  readmeContent: string | null,
  ingestionQuery: string,
  etag: string | null = null,
) {
  const canonicalOwner = gh.owner.login;
  const canonicalName = gh.name;
  const defaultBranch = gh.default_branch || 'main';
  const topics = Array.isArray(gh.topics) ? gh.topics.map((t) => t.toLowerCase()) : [];
  const licenseName =
    gh.license?.spdx_id && gh.license.spdx_id !== 'NOASSERTION'
      ? gh.license.spdx_id
      : gh.license?.name ?? null;
  const cleanWebsite = validatePublicHttpUrl(gh.homepage);
  const lastCommitAt = gh.pushed_at || gh.updated_at || gh.created_at;

  const readmeImages = extractReadmeAssets(readmeContent, canonicalOwner, canonicalName, defaultBranch);
  const installCommands = extractInstallCommands(readmeContent, canonicalOwner, canonicalName);
  const featureHighlights = extractFeatureHighlights(readmeContent, gh.description, topics);
  const codeSnippet = extractCodeSnippet(readmeContent, gh.language, canonicalOwner, canonicalName);
  const archetype = classifyRepoArchetype({
    topics,
    description: gh.description,
    websiteUrl: cleanWebsite,
    primaryLanguage: gh.language,
    readmeContent,
  });

  const quality = evaluateRepositoryQuality({
    isPrivate: gh.private,
    isArchived: gh.archived,
    sizeKb: gh.size ?? 1,
    readmeContent,
    lastCommitAt,
    description: gh.description,
    topics,
    licenseName,
    releaseCount: 0,
    isFork: gh.fork,
    forkAheadBy: gh.fork ? 0 : null,
    owner: canonicalOwner,
    name: canonicalName,
  });

  return {
    quality,
    record: {
      github_repository_id: gh.id,
      owner: canonicalOwner,
      name: canonicalName,
      owner_avatar_url: gh.owner.avatar_url,
      description: gh.description,
      github_url: gh.html_url,
      website_url: cleanWebsite,
      primary_language: gh.language,
      topics,
      star_count: gh.stargazers_count ?? 0,
      fork_count: gh.forks_count ?? 0,
      watcher_count: gh.watchers_count ?? 0,
      open_issues_count: gh.open_issues_count ?? 0,
      license_name: licenseName,
      default_branch: defaultBranch,
      readme_content: readmeContent ? readmeContent.slice(0, 180_000) : null,
      readme_images: readmeImages,
      preview_image: readmeImages[0] ?? null,
      feature_highlights: featureHighlights,
      install_commands: installCommands,
      code_snippet: codeSnippet,
      archetype,
      ingestion_source: 'github_ingest' as const,
      ingestion_query: ingestionQuery,
      is_fork: Boolean(gh.fork),
      fork_ahead_by: null,
      is_archived: Boolean(gh.archived),
      last_commit_at: lastCommitAt,
      github_created_at: gh.created_at,
      quality_score: quality.qualityScore,
      quality_breakdown: quality.breakdown,
      moderation_status: quality.moderationStatus,
      moderation_reason: quality.warnings.length > 0 ? quality.warnings.join(' ') : null,
      github_etag: etag,
      last_synced_at: new Date().toISOString(),
    },
  };
}
