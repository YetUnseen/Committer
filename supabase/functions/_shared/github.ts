export class GitHubApiError extends Error {
  status: number;
  code: string;
  resetAt?: string;

  constructor(status: number, code: string, message: string, resetAt?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.resetAt = resetAt;
  }
}

export interface GitHubFetchOptions {
  token?: string | null;
  method?: string;
  etag?: string | null;
  accept?: string;
}

export interface GitHubResponse<T> {
  status: number;
  notModified: boolean;
  data: T;
  etag: string | null;
  scopes: string[];
  rateRemaining: number | null;
  rateResetAt: string | null;
}

export async function githubFetch<T>(path: string, opts: GitHubFetchOptions = {}): Promise<GitHubResponse<T>> {
  const url = path.startsWith('https://') ? path : `https://api.github.com${path}`;
  const method = (opts.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'User-Agent': 'Committer-Platform/1.0',
    Accept: opts.accept ?? 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.etag) {
    headers['If-None-Match'] = opts.etag;
  }
  if (method === 'PUT' || method === 'POST') {
    headers['Content-Length'] = '0';
  }

  const maxAttempts = 3;
  let attempt = 0;

  while (attempt < maxAttempts) {
    attempt++;
    const res = await fetch(url, { method, headers });

    const remainingHeader = res.headers.get('X-RateLimit-Remaining');
    const resetHeader = res.headers.get('X-RateLimit-Reset');
    const retryAfterHeader = res.headers.get('Retry-After');
    const rateRemaining = remainingHeader !== null ? Number(remainingHeader) : null;
    const rateResetAt = resetHeader
      ? new Date(Number(resetHeader) * 1000).toISOString()
      : retryAfterHeader
        ? new Date(Date.now() + Number(retryAfterHeader) * 1000).toISOString()
        : null;
    const scopesHeader = res.headers.get('X-OAuth-Scopes') ?? '';
    const scopes = scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (res.status === 304) {
      return {
        status: 304,
        notModified: true,
        data: null as T,
        etag: res.headers.get('ETag'),
        scopes,
        rateRemaining,
        rateResetAt,
      };
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
      continue;
    }

    if (res.status === 401) {
      throw new GitHubApiError(401, 'TOKEN_EXPIRED', 'GitHub authorization expired or was revoked. Please reconnect GitHub.');
    }

    if (res.status === 403 || res.status === 429) {
      const text = await res.text().catch(() => '');
      const isSecondaryLimit = Boolean(retryAfterHeader) || /secondary rate limit|rate limit exceeded/i.test(text);
      if (rateRemaining === 0 || res.status === 429 || isSecondaryLimit) {
        throw new GitHubApiError(
          429,
          'GITHUB_RATE_LIMITED',
          `GitHub API rate limit reached.${rateResetAt ? ` Resets at ${rateResetAt}.` : ''}`,
          rateResetAt ?? undefined,
        );
      }
      throw new GitHubApiError(403, 'GITHUB_FORBIDDEN', 'GitHub declined the request due to permissions or repository access.');
    }

    if (res.status === 404) {
      throw new GitHubApiError(404, 'GITHUB_NOT_FOUND', 'Repository or resource was not found on GitHub.');
    }

    if (res.status === 451) {
      throw new GitHubApiError(451, 'GITHUB_UNAVAILABLE_LEGAL', 'Repository is unavailable on GitHub.');
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new GitHubApiError(res.status, 'GITHUB_ERROR', text || `GitHub API returned ${res.status}`);
    }

    if (res.status === 204) {
      return {
        status: 204,
        notModified: false,
        data: null as T,
        etag: res.headers.get('ETag'),
        scopes,
        rateRemaining,
        rateResetAt,
      };
    }

    const contentType = res.headers.get('Content-Type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();

    return {
      status: res.status,
      notModified: false,
      data: data as T,
      etag: res.headers.get('ETag'),
      scopes,
      rateRemaining,
      rateResetAt,
    };
  }

  throw new GitHubApiError(503, 'GITHUB_UNAVAILABLE', 'GitHub API is temporarily unavailable.');
}
