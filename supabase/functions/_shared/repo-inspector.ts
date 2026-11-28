import { githubFetch } from './github.ts';
import { decryptToken } from './crypto.ts';
import { getServiceClient } from './supabase.ts';
import {
  classifyRepoArchetype,
  evaluateRepositoryQuality,
  extractCodeSnippet,
  extractFeatureHighlights,
  extractInstallCommands,
  extractReadmeAssets,
  validatePublicHttpUrl,
  type ManifestHints,
  type QualityCheckResult,
  type RepoArchetype,
} from './repo-logic.ts';

interface GitHubRepoPayload {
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
  subscribers_count?: number;
  watchers_count: number;
  open_issues_count?: number;
  default_branch: string;
  pushed_at: string | null;
  created_at: string;
  license?: { spdx_id?: string; name?: string } | null;
  owner: { login: string; avatar_url: string };
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; triage?: boolean; pull?: boolean };
  parent?: { full_name: string; default_branch: string; owner: { login: string } };
}

export interface InspectedRepository {
  github_repository_id: number;
  owner: string;
  name: string;
  full_name: string;
  owner_avatar_url: string;
  description: string | null;
  github_url: string;
  website_url: string | null;
  primary_language: string | null;
  topics: string[];
  star_count: number;
  fork_count: number;
  watcher_count: number;
  open_issues_count: number;
  license_name: string | null;
  default_branch: string;
  readme_content: string | null;
  readme_images: string[];
  preview_image: string | null;
  feature_highlights: string[];
  install_commands: string[];
  code_snippet: string;
  archetype: RepoArchetype;
  can_manage: boolean;
  is_fork: boolean;
  fork_ahead_by: number | null;
  is_archived: boolean;
  last_commit_at: string | null;
  github_created_at: string;
  github_etag: string | null;
  quality: QualityCheckResult;
}

export interface ResolvedGitHubIdentity {
  userToken: string | null;
  fallbackToken: string | null;
  scopes: string[];
  githubLogin: string | null;
  isAdmin: boolean;
}

export async function resolveUserGitHubIdentity(userId: string): Promise<ResolvedGitHubIdentity> {
  const db = getServiceClient();
  const [{ data: tokenRow }, { data: profile }] = await Promise.all([
    db.from('github_oauth_tokens').select('encrypted_token, scopes, github_login').eq('user_id', userId).maybeSingle(),
    db.from('profiles').select('github_username, role').eq('id', userId).maybeSingle(),
  ]);

  const isAdmin = profile?.role === 'admin';
  const githubLogin = tokenRow?.github_login || profile?.github_username || null;
  const fallbackToken = Deno.env.get('GITHUB_APP_FALLBACK_TOKEN') ?? null;

  if (tokenRow?.encrypted_token) {
    try {
      const userToken = await decryptToken(tokenRow.encrypted_token);
      return { userToken, fallbackToken, scopes: tokenRow.scopes ?? [], githubLogin, isAdmin };
    } catch {
      return { userToken: null, fallbackToken, scopes: [], githubLogin, isAdmin };
    }
  }

  return { userToken: null, fallbackToken, scopes: [], githubLogin, isAdmin };
}

export function computeCanManage(
  gh: Pick<GitHubRepoPayload, 'owner' | 'permissions'>,
  caller: { githubLogin?: string | null; isAdmin?: boolean; hasUserToken?: boolean },
): boolean {
  if (caller.isAdmin) return true;
  if (!caller.hasUserToken) return false;
  if (caller.githubLogin && gh.owner.login.toLowerCase() === caller.githubLogin.toLowerCase()) return true;
  return Boolean(gh.permissions?.admin || gh.permissions?.maintain || gh.permissions?.push);
}

export async function inspectGitHubRepository(
  owner: string,
  repo: string,
  token: string | null,
  caller: { githubLogin?: string | null; isAdmin?: boolean; hasUserToken?: boolean } = {},
): Promise<InspectedRepository> {
  const repoRes = await githubFetch<GitHubRepoPayload>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { token },
  );
  const gh = repoRes.data;
  const canonicalOwner = gh.owner.login;
  const canonicalName = gh.name;
  const defaultBranch = gh.default_branch || 'main';

  const canManage = computeCanManage(gh, caller);

  let readmeContent: string | null = null;
  try {
    const readmeRes = await githubFetch<string>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalName)}/readme`,
      { token, accept: 'application/vnd.github.raw+json' },
    );
    if (typeof readmeRes.data === 'string') {
      readmeContent = readmeRes.data.slice(0, 180_000);
    }
  } catch {
    readmeContent = null;
  }

  let lastCommitAt = gh.pushed_at;
  try {
    const commitsRes = await githubFetch<Array<{ commit?: { committer?: { date?: string } } }>>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalName)}/commits?per_page=1`,
      { token },
    );
    const latestCommitDate = commitsRes.data?.[0]?.commit?.committer?.date;
    if (latestCommitDate) lastCommitAt = latestCommitDate;
  } catch {
    // Keep pushed_at fallback
  }

  let releaseCount = 0;
  try {
    const relRes = await githubFetch<Array<{ id: number }>>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalName)}/releases?per_page=5`,
      { token },
    );
    releaseCount = Array.isArray(relRes.data) ? relRes.data.length : 0;
  } catch {
    releaseCount = 0;
  }

  let forkAheadBy: number | null = null;
  if (gh.fork && gh.parent) {
    try {
      const compareRes = await githubFetch<{ ahead_by?: number }>(
        `/repos/${gh.parent.full_name}/compare/${gh.parent.default_branch}...${canonicalOwner}:${defaultBranch}`,
        { token },
      );
      forkAheadBy = compareRes.data?.ahead_by ?? 0;
    } catch {
      forkAheadBy = 0;
    }
  }

  const manifests: ManifestHints = {};
  try {
    const contentsRes = await githubFetch<Array<{ name: string; type: string }>>(
      `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalName)}/contents`,
      { token },
    );
    if (Array.isArray(contentsRes.data)) {
      const names = new Set(contentsRes.data.map((f) => f.name.toLowerCase()));
      manifests.hasPackageJson = names.has('package.json');
      manifests.hasCargoToml = names.has('cargo.toml');
      manifests.hasPyprojectToml = names.has('pyproject.toml') || names.has('requirements.txt');
      manifests.hasGoMod = names.has('go.mod');

      if (manifests.hasPackageJson) {
        try {
          const pkgRes = await githubFetch<string>(
            `/repos/${encodeURIComponent(canonicalOwner)}/${encodeURIComponent(canonicalName)}/contents/package.json`,
            { token, accept: 'application/vnd.github.raw+json' },
          );
          if (typeof pkgRes.data === 'string') {
            const parsed = JSON.parse(pkgRes.data);
            manifests.packageScripts = parsed?.scripts ?? {};
          }
        } catch {
          // Ignore package.json parse failure
        }
      }
    }
  } catch {
    // Ignore contents listing error
  }

  const topics = Array.isArray(gh.topics) ? gh.topics.map((t) => t.toLowerCase()) : [];
  const licenseName =
    gh.license?.spdx_id && gh.license.spdx_id !== 'NOASSERTION' ? gh.license.spdx_id : gh.license?.name ?? null;
  const readmeImages = extractReadmeAssets(readmeContent, canonicalOwner, canonicalName, defaultBranch);
  const installCommands = extractInstallCommands(readmeContent, canonicalOwner, canonicalName, manifests);
  const featureHighlights = extractFeatureHighlights(readmeContent, gh.description, topics);
  const codeSnippet = extractCodeSnippet(readmeContent, gh.language, canonicalOwner, canonicalName);
  const cleanWebsite = validatePublicHttpUrl(gh.homepage);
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
    sizeKb: gh.size,
    readmeContent,
    lastCommitAt,
    description: gh.description,
    topics,
    licenseName,
    releaseCount,
    isFork: gh.fork,
    forkAheadBy,
    owner: canonicalOwner,
    name: canonicalName,
  });

  return {
    github_repository_id: gh.id,
    owner: canonicalOwner,
    name: canonicalName,
    full_name: `${canonicalOwner}/${canonicalName}`,
    owner_avatar_url: gh.owner.avatar_url,
    description: gh.description,
    github_url: gh.html_url,
    website_url: cleanWebsite,
    primary_language: gh.language,
    topics,
    star_count: gh.stargazers_count ?? 0,
    fork_count: gh.forks_count ?? 0,
    watcher_count: gh.subscribers_count ?? gh.watchers_count ?? 0,
    open_issues_count: gh.open_issues_count ?? 0,
    license_name: licenseName,
    default_branch: defaultBranch,
    readme_content: readmeContent,
    readme_images: readmeImages,
    preview_image: readmeImages[0] ?? null,
    feature_highlights: featureHighlights,
    install_commands: installCommands,
    code_snippet: codeSnippet,
    archetype,
    can_manage: canManage,
    is_fork: gh.fork,
    fork_ahead_by: forkAheadBy,
    is_archived: gh.archived,
    last_commit_at: lastCommitAt,
    github_created_at: gh.created_at,
    github_etag: repoRes.etag,
    quality,
  };
}
