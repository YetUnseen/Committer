import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAnonymousAffinitySnapshot,
  isRepoDismissedAnonymously,
  recordAnonymousInteraction,
  resetAnonymousDismissedRepos,
  setAnonymousPreferredTechnologies,
} from '@/lib/anonymous-telemetry';
import {
  assignLocalCollection,
  createLocalCollection,
  deleteLocalCollection,
  getLocalCollections,
  getLocalStack,
  importStackFromJson,
  toggleLocalBookmark,
} from '@/lib/local-stack';
import {
  PublicGitHubRateLimitError,
  fetchPublicRepoDetail,
  normalizePublicGitHubRepo,
  type GitHubRestRepo,
} from '@/lib/public-github';
import { scoreAndDiversifyFeed } from '@/lib/recommendations';
import { exportStackAsJson } from '@/lib/stack-utils';
import {
  buildIngestionSlices,
  normalizeIngestedRepoPayload,
  pickNextIngestionSlices,
} from '../../../supabase/functions/_shared/ingestion-strategy';

const sampleGhRepo: GitHubRestRepo = {
  id: 77420,
  name: 'oxide-cli',
  full_name: 'ferris/oxide-cli',
  private: false,
  archived: false,
  fork: false,
  size: 420,
  html_url: 'https://github.com/ferris/oxide-cli',
  homepage: 'https://oxide-cli.dev',
  description: 'A zero-allocation Rust terminal multiplexer and task inspector.',
  language: 'Rust',
  topics: ['rust', 'cli', 'terminal'],
  stargazers_count: 84,
  forks_count: 7,
  watchers_count: 11,
  open_issues_count: 5,
  default_branch: 'main',
  pushed_at: new Date().toISOString(),
  created_at: '2026-09-01T00:00:00Z',
  license: { spdx_id: 'MIT', name: 'MIT License' },
  owner: { login: 'ferris', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
};

describe('Public-first GitHub discovery, ingestion strategy, local stack, and anonymous telemetry', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes GitHub REST repositories and filters private/local SSRF homepage URLs', () => {
    const repo = normalizePublicGitHubRepo(
      { ...sampleGhRepo, homepage: 'http://127.0.0.1:8080/internal' },
      '# oxide-cli\n\n![Demo](./assets/demo.png)\n\n```bash\ncargo install oxide-cli\n```',
    );

    expect(repo.id).toBe('gh-77420');
    expect(repo.full_name).toBe('ferris/oxide-cli');
    expect(repo.owner_avatar_url).toBe('https://avatars.githubusercontent.com/u/1?v=4');
    expect(repo.open_issues_count).toBe(5);
    expect(repo.website_url).toBeNull();
    expect(repo.readme_images).toEqual([
      'https://raw.githubusercontent.com/ferris/oxide-cli/main/assets/demo.png',
    ]);
    expect(repo.install_commands).toContain('cargo install oxide-cli');
    expect(repo.ingestion_source).toBe('github_live');
  });

  it('uses ETag conditional requests (304) and handles GitHub 429 rate limits gracefully', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1st call: /repos/... -> 200 with ETag
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sampleGhRepo), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ETag: '"etag-123"' },
        }),
      )
      // 2nd call: raw README
      .mockResolvedValueOnce(new Response('# oxide-cli\n\nFast CLI docs.', { status: 200 }));

    const detail = await fetchPublicRepoDetail('ferris', 'oxide-cli');
    expect(detail?.full_name).toBe('ferris/oxide-cli');
    expect(detail?.readme_content).toContain('Fast CLI docs.');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Clear TTL timestamp to force conditional If-None-Match validation on /repos/...
    const cacheKey = 'committer_gh_cache_v1:/repos/ferris/oxide-cli';
    const rawEntry = JSON.parse(window.sessionStorage.getItem(cacheKey) || '{}');
    rawEntry.storedAt = 0;
    window.sessionStorage.setItem(cacheKey, JSON.stringify(rawEntry));

    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 304 }));

    const revalidated = await fetchPublicRepoDetail('ferris', 'oxide-cli');
    expect(revalidated?.star_count).toBe(84);
    expect(fetchSpy.mock.calls[2][1]?.headers).toMatchObject({ 'If-None-Match': '"etag-123"' });

    // Uncached 429 raises structured PublicGitHubRateLimitError
    window.sessionStorage.clear();
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'rate limit exceeded' }), {
        status: 429,
        headers: { 'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 120) },
      }),
    );

    await expect(fetchPublicRepoDetail('other', 'repo')).rejects.toBeInstanceOf(PublicGitHubRateLimitError);
  });

  it('builds diverse multi-slice ingestion queries, rotates least-recent slices, and normalizes ingested payloads', () => {
    const slices = buildIngestionSlices(new Date('2026-11-27T00:00:00Z'));
    expect(slices.length).toBeGreaterThanOrEqual(10);
    expect(slices.some((s) => s.key.startsWith('fresh-'))).toBe(true);
    expect(slices.some((s) => s.key.startsWith('topic-'))).toBe(true);
    expect(slices.some((s) => s.query.includes('created:>='))).toBe(true);

    const nextTwo = pickNextIngestionSlices(['fresh-rust', 'fresh-typescript'], 2);
    expect(nextTwo.map((s) => s.key)).not.toContain('fresh-rust');
    expect(nextTwo.map((s) => s.key)).not.toContain('fresh-typescript');

    const normalized = normalizeIngestedRepoPayload(
      { ...sampleGhRepo, private: false, size: 500 },
      '# oxide-cli\n\n## Overview\n\nDetailed documentation for this Rust CLI tool.\n\n```bash\ncargo install oxide-cli\n```',
      'topic:cli',
    );
    expect(normalized.quality.passed).toBe(true);
    expect(normalized.record.open_issues_count).toBe(5);
    expect(normalized.record.ingestion_source).toBe('github_ingest');
    expect(normalized.record.ingestion_query).toBe('topic:cli');
  });

  it('persists anonymous My Stack saves, collections, and JSON round-trip import/export across reloads', () => {
    const rustRepo = normalizePublicGitHubRepo(sampleGhRepo);
    const goRepo = normalizePublicGitHubRepo({
      ...sampleGhRepo,
      id: 88101,
      name: 'goproxy',
      full_name: 'netdev/goproxy',
      html_url: 'https://github.com/netdev/goproxy',
      owner: { login: 'netdev', avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' },
      language: 'Go',
      topics: ['networking', 'proxy'],
      stargazers_count: 510,
    });

    expect(toggleLocalBookmark(rustRepo).saved).toBe(true);
    expect(toggleLocalBookmark(goRepo).saved).toBe(true);
    expect(getLocalStack()).toHaveLength(2);

    const col = createLocalCollection('Daily CLI');
    assignLocalCollection([rustRepo.id], col.id);

    // Reload read from localStorage
    const saved = getLocalStack();
    const cols = getLocalCollections();
    expect(cols.map((c) => c.name)).toContain('Daily CLI');
    expect(saved.find((r) => r.id === rustRepo.id)?.collection_id).toBe(col.id);

    const exportedJson = exportStackAsJson(saved, cols);

    // Clear storage and re-import JSON
    window.localStorage.clear();
    expect(getLocalStack()).toHaveLength(0);

    const importRes = importStackFromJson(exportedJson);
    expect(importRes.importedCount).toBe(2);
    expect(importRes.collectionsCreated).toBe(1);
    expect(getLocalStack()).toHaveLength(2);
    expect(getLocalCollections()[0].name).toBe('Daily CLI');

    // Rejects invalid JSON cleanly
    expect(() => importStackFromJson('{not-json')).toThrow(/Invalid JSON/i);

    // Deleting a collection uncategorizes items without deleting bookmarks
    deleteLocalCollection(getLocalCollections()[0].id);
    expect(getLocalCollections()).toHaveLength(0);
    expect(getLocalStack()).toHaveLength(2);
    expect(getLocalStack().every((r) => r.collection_id === null)).toBe(true);
  });

  it('adapts For You recommendations and dismissals to anonymous interactions without login', () => {
    const rustRepo = normalizePublicGitHubRepo({ ...sampleGhRepo, stargazers_count: 350 });
    const pyRepo = normalizePublicGitHubRepo({
      ...sampleGhRepo,
      id: 99202,
      name: 'pychart',
      full_name: 'pydev/pychart',
      html_url: 'https://github.com/pydev/pychart',
      owner: { login: 'pydev', avatar_url: 'https://avatars.githubusercontent.com/u/3?v=4' },
      language: 'Python',
      topics: ['visualization', 'charts'],
      stargazers_count: 420,
    });

    setAnonymousPreferredTechnologies(['rust', 'cli']);
    recordAnonymousInteraction(rustRepo, 'readme_open');
    recordAnonymousInteraction(rustRepo, 'save');

    const snapshot = buildAnonymousAffinitySnapshot([rustRepo]);
    const ranked = scoreAndDiversifyFeed([pyRepo, rustRepo], snapshot);

    expect(ranked[0].repo.full_name).toBe('ferris/oxide-cli');
    expect(ranked[0].reason).toMatch(/stack|Rust|cli/i);

    recordAnonymousInteraction(pyRepo, 'hide');
    expect(isRepoDismissedAnonymously(pyRepo.id)).toBe(true);
    const afterHide = scoreAndDiversifyFeed([pyRepo, rustRepo], buildAnonymousAffinitySnapshot([rustRepo]));
    expect(afterHide.map((r) => r.repo.id)).not.toContain(pyRepo.id);

    resetAnonymousDismissedRepos();
    expect(isRepoDismissedAnonymously(pyRepo.id)).toBe(false);
  });
});
