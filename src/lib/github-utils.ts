import type { RepoArchetype } from '@/types/domain';

export interface ParsedGitHubRepo {
  owner: string;
  name: string;
  canonicalUrl: string;
}

export interface QualityCheckResult {
  passed: boolean;
  moderationStatus: 'approved' | 'flagged' | 'rejected';
  qualityScore: number;
  failures: string[];
  warnings: string[];
  breakdown: {
    readmeCompleteness: number;
    activity: number;
    documentation: number;
    license: number;
    releases: number;
    originality: number;
    description: number;
  };
}

export interface ManifestHints {
  hasPackageJson?: boolean;
  packageScripts?: Record<string, string>;
  hasCargoToml?: boolean;
  hasPyprojectToml?: boolean;
  hasGoMod?: boolean;
  packageName?: string;
}

const VALID_SEGMENT = /^[A-Za-z0-9_.-]+$/;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true;
  }

  return false;
}

export function validatePublicHttpUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 400) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
  if (isPrivateOrLocalHostname(parsed.hostname)) return null;

  return parsed.toString();
}

export function buildWebsiteScreenshotUrl(websiteUrl: string | null | undefined): string | null {
  const safe = validatePublicHttpUrl(websiteUrl);
  if (!safe || !safe.startsWith('https://')) return null;
  return `https://api.microlink.io/?url=${encodeURIComponent(safe)}&screenshot=true&meta=false&embed=screenshot.url`;
}

export function parseGitHubUrl(input: string): ParsedGitHubRepo | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let normalized = trimmed;
  if (/^github\.com\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  } else if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalized)) {
    normalized = `https://github.com/${normalized}`;
  }

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const segments = url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length < 2) return null;

  const owner = segments[0];
  const rawRepo = segments[1].replace(/\.git$/i, '');

  const reservedOwners = new Set([
    'settings',
    'marketplace',
    'explore',
    'topics',
    'trending',
    'collections',
    'events',
    'sponsors',
    'login',
    'signup',
    'orgs',
    'notifications',
  ]);
  if (reservedOwners.has(owner.toLowerCase())) return null;

  if (!VALID_SEGMENT.test(owner) || !VALID_SEGMENT.test(rawRepo)) return null;
  if (owner === '.' || owner === '..' || rawRepo === '.' || rawRepo === '..') return null;

  return {
    owner,
    name: rawRepo,
    canonicalUrl: `https://github.com/${owner}/${rawRepo}`,
  };
}

function normalizeRelativeRepoPath(rawPath: string): string | null {
  const withoutHashOrQuery = rawPath.split('#')[0].split('?')[0];
  const parts = withoutHashOrQuery
    .replace(/^\.?\//, '')
    .replace(/^\/+/, '')
    .split('/')
    .filter((s) => s && s !== '.');

  if (parts.length === 0 || parts.some((s) => s === '..')) return null;
  return parts.join('/');
}

export function resolveGitHubAssetUrl(
  rawUrl: string,
  owner: string,
  repo: string,
  defaultBranch: string,
): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    const blobMatch = trimmed.match(
      /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i,
    );
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}/${blobMatch[4]}`;
    }
    return trimmed;
  }

  const cleanPath = normalizeRelativeRepoPath(trimmed);
  if (!cleanPath) return null;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(defaultBranch)}/${cleanPath}`;
}

export function resolveGitHubLinkUrl(
  rawHref: string,
  owner: string,
  repo: string,
  defaultBranch: string,
): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return null;

  if (trimmed.startsWith('#')) {
    return trimmed;
  }
  if (/^(https?:|mailto:)/i.test(trimmed)) {
    return trimmed;
  }

  const hashIdx = trimmed.indexOf('#');
  const hash = hashIdx >= 0 ? trimmed.slice(hashIdx) : '';
  const cleanPath = normalizeRelativeRepoPath(trimmed);
  if (!cleanPath) return null;

  return `https://github.com/${owner}/${repo}/blob/${encodeURIComponent(defaultBranch)}/${cleanPath}${hash}`;
}

const BADGE_URL_PATTERNS = [
  /img\.shields\.io/i,
  /shields\.io\/badge/i,
  /badge\.fury\.io/i,
  /codecov\.io/i,
  /coveralls\.io/i,
  /travis-ci\.(org|com)/i,
  /github\.com\/.*\/workflows\/.*\/badge\.svg/i,
  /github\.com\/.*\/actions\/workflows\/.*\/badge\.svg/i,
  /badgen\.net/i,
  /sonarcloud\.io/i,
  /vercel\.com\/button/i,
  /deploy\.workers\.cloudflare\.com/i,
  /\.svg(\?.*)?$/i,
];

export function isBadgeOrIconUrl(url: string): boolean {
  return BADGE_URL_PATTERNS.some((re) => re.test(url));
}

export function extractReadmeAssets(
  markdown: string | null | undefined,
  owner: string,
  repo: string,
  defaultBranch: string,
): string[] {
  if (!markdown) return [];

  const candidates: string[] = [];
  const mdImgRegex = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  const htmlImgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;

  let match: RegExpExecArray | null;
  while ((match = mdImgRegex.exec(markdown)) !== null) {
    candidates.push(match[1]);
  }
  while ((match = htmlImgRegex.exec(markdown)) !== null) {
    candidates.push(match[1]);
  }

  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const raw of candidates) {
    const abs = resolveGitHubAssetUrl(raw, owner, repo, defaultBranch);
    if (!abs || isBadgeOrIconUrl(abs) || seen.has(abs)) continue;
    seen.add(abs);
    resolved.push(abs);
    if (resolved.length >= 6) break;
  }

  return resolved;
}

export function extractInstallCommands(
  markdown: string | null | undefined,
  owner: string,
  repo: string,
  manifests: ManifestHints = {},
): string[] {
  const commands: string[] = [
    `git clone https://github.com/${owner}/${repo}.git`,
    `cd ${repo}`,
  ];
  const seen = new Set(commands);

  const addCmd = (cmd: string) => {
    const clean = cmd.trim();
    if (!clean || clean.length > 140 || seen.has(clean)) return;
    seen.add(clean);
    commands.push(clean);
  };

  if (markdown) {
    const codeBlockRegex = /```(?:bash|sh|shell|zsh|console|terminal)?\n([\s\S]*?)```/gi;
    let block: RegExpExecArray | null;
    const installLineRegex =
      /^(?:\$\s*)?((?:npm|pnpm|yarn|bun|cargo|pip|pip3|uv|poetry|go|brew|docker|npx|python3?)\s+(?:install|i|add|run|build|clone|get|compose|test|dev)[^\n]*)$/i;

    while ((block = codeBlockRegex.exec(markdown)) !== null) {
      const lines = block[1].split('\n');
      for (const line of lines) {
        const cleaned = line.trim().replace(/^\$\s*/, '');
        const match = cleaned.match(installLineRegex);
        if (match && !match[1].startsWith('git clone')) {
          addCmd(match[1]);
          if (commands.length >= 5) return commands;
        }
      }
    }
  }

  if (commands.length < 4) {
    if (manifests.hasPackageJson) {
      addCmd('npm install');
      if (manifests.packageScripts?.dev) addCmd('npm run dev');
      else if (manifests.packageScripts?.start) addCmd('npm start');
    } else if (manifests.hasCargoToml) {
      addCmd('cargo build --release');
    } else if (manifests.hasPyprojectToml) {
      addCmd('pip install -e .');
    } else if (manifests.hasGoMod) {
      addCmd('go build ./...');
    }
  }

  return commands.slice(0, 5);
}

export function extractFeatureHighlights(
  markdown: string | null | undefined,
  description: string | null | undefined,
  topics: string[] = [],
): string[] {
  const highlights: string[] = [];
  if (markdown) {
    const lines = markdown.split('\n');
    let inFeaturesSection = false;
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (/^#{1,3}\s+/.test(line)) {
        inFeaturesSection = /features|highlights|why|capabilities|what it does/i.test(line);
        continue;
      }
      if (/^[-*+]\s+/.test(line)) {
        const cleaned = line
          .replace(/^[-*+]\s+/, '')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[`*_~]/g, '')
          .trim();
        if (cleaned.length >= 16 && cleaned.length <= 120 && !/^http/i.test(cleaned)) {
          if (inFeaturesSection || highlights.length < 3) {
            highlights.push(cleaned);
          }
        }
      }
      if (highlights.length >= 3) break;
    }
  }

  if (highlights.length === 0 && description) {
    highlights.push(description.slice(0, 120));
  }
  if (highlights.length < 2 && topics.length > 0) {
    highlights.push(`Built around ${topics.slice(0, 4).join(', ')}`);
  }

  return highlights.slice(0, 3);
}

export function extractCodeSnippet(
  markdown: string | null | undefined,
  primaryLanguage: string | null | undefined,
  owner: string,
  repo: string,
): string {
  if (markdown) {
    const codeRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let match: RegExpExecArray | null;
    while ((match = codeRegex.exec(markdown)) !== null) {
      const lang = (match[1] || '').toLowerCase();
      const body = match[2].trim();
      if (body.length >= 24 && body.length <= 420 && lang !== 'mermaid') {
        return body.split('\n').slice(0, 9).join('\n');
      }
    }
  }

  const langHint = (primaryLanguage || 'shell').toLowerCase();
  return `// ${owner}/${repo} (${langHint})\ngit clone https://github.com/${owner}/${repo}.git`;
}

export function classifyRepoArchetype(input: {
  topics?: string[];
  description?: string | null;
  websiteUrl?: string | null;
  primaryLanguage?: string | null;
  readmeContent?: string | null;
}): RepoArchetype {
  const topics = (input.topics || []).map((t) => t.toLowerCase());
  const text = `${input.description || ''} ${topics.join(' ')} ${(input.readmeContent || '').slice(0, 600)}`.toLowerCase();

  if (
    topics.some((t) => ['self-hosted', 'selfhosted', 'homelab', 'docker', 'kubernetes'].includes(t)) ||
    /docker compose|self-host/i.test(text)
  ) {
    return 'self_hosted';
  }
  if (topics.some((t) => ['cli', 'terminal', 'tui', 'shell'].includes(t)) || /\bcli\b|command[- ]line/i.test(text)) {
    return 'cli';
  }
  if (
    topics.some((t) => ['library', 'sdk', 'framework', 'package', 'crate'].includes(t)) ||
    /\blibrary\b|\bsdk\b|\bnpm install\b|\bcargo add\b/i.test(text)
  ) {
    return 'library';
  }
  if (input.websiteUrl || topics.some((t) => ['web', 'webapp', 'nextjs', 'react', 'frontend', 'saas'].includes(t))) {
    return 'web_app';
  }
  return 'dev_utility';
}

export interface QualityEvaluationInput {
  isPrivate: boolean;
  isArchived: boolean;
  sizeKb: number;
  readmeContent: string | null;
  lastCommitAt: string | null;
  description: string | null;
  topics: string[];
  licenseName: string | null;
  releaseCount: number;
  isFork: boolean;
  forkAheadBy: number | null;
  owner: string;
  name: string;
}

const SPAM_PATTERNS = [
  /free\s+nitro/i,
  /crypto\s+airdrop\s+bot/i,
  /auto\s+follower\s+hack/i,
  /crack\s+keygen/i,
  /undetected\s+aimbot/i,
  /telegram\s+pump\s+signal/i,
];

export function evaluateRepositoryQuality(input: QualityEvaluationInput): QualityCheckResult {
  const failures: string[] = [];
  const warnings: string[] = [];

  if (input.isPrivate) {
    failures.push('Repository is private. Only public GitHub repositories can be listed.');
  }
  if (input.isArchived) {
    failures.push('Repository is archived and no longer actively maintained.');
  }
  if (input.sizeKb <= 0) {
    failures.push('Repository appears to be empty (0 KB).');
  }
  if (!input.name || !input.owner) {
    failures.push('Invalid repository metadata (missing owner or name).');
  }

  const readmeLen = (input.readmeContent || '').trim().length;
  if (readmeLen < 80) {
    failures.push('Repository has no meaningful README (requires at least 80 characters of documentation).');
  }

  if (!input.lastCommitAt) {
    failures.push('Repository commit history could not be verified.');
  } else {
    const commitDate = new Date(input.lastCommitAt).getTime();
    const twelveMonthsAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
    if (Number.isNaN(commitDate) || commitDate < twelveMonthsAgo) {
      failures.push('Repository has no commits within the previous 12 months.');
    }
  }

  const combinedText = `${input.name} ${input.description || ''} ${(input.readmeContent || '').slice(0, 1500)}`;
  if (SPAM_PATTERNS.some((re) => re.test(combinedText))) {
    failures.push('Repository triggered automated spam/abuse heuristics.');
  }

  let readmeCompleteness = 0;
  if (readmeLen >= 1200) readmeCompleteness = 25;
  else if (readmeLen >= 500) readmeCompleteness = 18;
  else if (readmeLen >= 80) readmeCompleteness = 10;

  let activity = 0;
  if (input.lastCommitAt) {
    const daysSinceCommit = (Date.now() - new Date(input.lastCommitAt).getTime()) / (1000 * 60 * 60 * 24);
    if (daysSinceCommit <= 14) activity = 20;
    else if (daysSinceCommit <= 60) activity = 15;
    else if (daysSinceCommit <= 180) activity = 10;
    else if (daysSinceCommit <= 365) activity = 5;
  }

  const hasHeadings = /^#{1,3}\s+/m.test(input.readmeContent || '');
  const hasCodeOrUsage = /```[\s\S]+?```/.test(input.readmeContent || '');
  const documentation = (hasHeadings ? 8 : 0) + (hasCodeOrUsage ? 7 : 0);

  const license = input.licenseName && input.licenseName !== 'NOASSERTION' ? 10 : 0;
  if (!license) warnings.push('No OSI license detected on GitHub.');

  const releases = input.releaseCount >= 3 ? 10 : input.releaseCount >= 1 ? 6 : 0;

  let originality = 12;
  if (input.isFork) {
    const ahead = input.forkAheadBy ?? 0;
    if (ahead < 3) {
      failures.push(
        `Forked repository has only ${ahead} original commit(s) ahead of upstream. Submit forks only when they contain meaningful original work.`,
      );
      originality = 0;
    } else if (ahead < 10) {
      warnings.push(`Forked repository (${ahead} commits ahead of upstream) will be queued for moderator review.`);
      originality = 6;
    } else {
      warnings.push(`Verified original fork (${ahead} commits ahead of upstream).`);
      originality = 10;
    }
  }

  const descLen = (input.description || '').trim().length;
  const description = (descLen >= 20 ? 5 : descLen > 0 ? 2 : 0) + (input.topics.length >= 2 ? 3 : 0);
  if (descLen < 12) warnings.push('Short or missing GitHub repository description.');

  const qualityScore = Math.min(
    100,
    readmeCompleteness + activity + documentation + license + releases + originality + description,
  );

  let moderationStatus: 'approved' | 'flagged' | 'rejected' = 'approved';
  if (failures.length > 0) {
    moderationStatus = 'rejected';
  } else if ((input.isFork && (input.forkAheadBy ?? 0) < 10) || qualityScore < 42) {
    moderationStatus = 'flagged';
  }

  return {
    passed: failures.length === 0,
    moderationStatus,
    qualityScore,
    failures,
    warnings,
    breakdown: {
      readmeCompleteness,
      activity,
      documentation,
      license,
      releases,
      originality,
      description,
    },
  };
}
