import { describe, expect, it } from 'vitest';
import {
  applyTimeDecay,
  explainRecommendation,
  scoreAndDiversifyFeed,
  updateAffinityScore,
  type UserAffinitySnapshot,
} from '../recommendations';
import type { Repository } from '@/types/domain';

function makeRepo(overrides: Partial<Repository>): Repository {
  return {
    id: 'repo-1',
    github_repository_id: 1,
    owner: 'acme',
    name: 'tool',
    full_name: 'acme/tool',
    description: 'Developer tool',
    editorial_summary: null,
    github_url: 'https://github.com/acme/tool',
    website_url: null,
    primary_language: 'Rust',
    topics: ['cli'],
    star_count: 500,
    fork_count: 20,
    watcher_count: 10,
    license_name: 'MIT',
    default_branch: 'main',
    readme_images: [],
    preview_image: null,
    feature_highlights: [],
    install_commands: [],
    code_snippet: null,
    is_fork: false,
    is_archived: false,
    last_commit_at: new Date().toISOString(),
    github_created_at: new Date().toISOString(),
    quality_score: 75,
    moderation_status: 'approved',
    submitted_by: 'user-1',
    submitted_at: new Date().toISOString(),
    last_synced_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('recommendation scoring, decay, diversity & explanations', () => {
  const now = Date.UTC(2026, 10, 27, 12, 0, 0);

  it('applies 30-day exponential decay and clamps affinity between -8 and 20', () => {
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    const decayed = applyTimeDecay(10, thirtyDaysAgo, now, 30);
    expect(decayed).toBeCloseTo(10 * Math.exp(-1), 2);

    expect(updateAffinityScore(19, new Date(now).toISOString(), 5, now)).toBe(20);
    expect(updateAffinityScore(-7, new Date(now).toISOString(), -5, now)).toBe(-8);
  });

  it('excludes dismissed repositories and penalizes repeated impressions', () => {
    const affinity: UserAffinitySnapshot = {
      languages: { rust: { score: 8, updatedAt: new Date(now).toISOString() } },
      topics: {},
      stackLanguages: new Set(),
      stackTopics: new Set(),
      dismissedRepoIds: new Set(['dismissed-1']),
      exposures: { 'overexposed-1': 5 },
    };

    const feed = scoreAndDiversifyFeed(
      [
        makeRepo({ id: 'dismissed-1', name: 'hidden-cli' }),
        makeRepo({ id: 'overexposed-1', name: 'seen-often' }),
        makeRepo({ id: 'fresh-seen-0', name: 'unseen-cli' }),
      ],
      affinity,
      now,
    );

    expect(feed.map((f) => f.repo.id)).not.toContain('dismissed-1');
    expect(feed[0].repo.id).toBe('fresh-seen-0');
  });

  it('interleaves ~20% fresh (<100 stars) repositories and diversifies consecutive languages', () => {
    const affinity: UserAffinitySnapshot = {
      languages: { rust: { score: 10, updatedAt: new Date(now).toISOString() } },
      topics: { cli: { score: 6, updatedAt: new Date(now).toISOString() } },
      stackLanguages: new Set(['rust']),
      stackTopics: new Set(['cli']),
      dismissedRepoIds: new Set(),
      exposures: {},
    };

    const repos: Repository[] = [
      makeRepo({ id: 'r1', primary_language: 'Rust', star_count: 800 }),
      makeRepo({ id: 'r2', primary_language: 'Rust', star_count: 750 }),
      makeRepo({ id: 'r3', primary_language: 'Rust', star_count: 700 }),
      makeRepo({ id: 'g1', primary_language: 'Go', star_count: 450 }),
      makeRepo({ id: 'f1', primary_language: 'Zig', star_count: 25, topics: ['systems'] }),
    ];

    const feed = scoreAndDiversifyFeed(repos, affinity, now);
    expect(feed).toHaveLength(5);
    expect(feed[4].repo.id).toBe('f1');
  });

  it('generates truthful recommendation explanations from actual signals', () => {
    expect(
      explainRecommendation({
        stackSimilarity: 6,
        langAffinity: 2,
        topicAffinity: 1,
        matchedTopic: 'cli',
        starGrowth7d: 0,
        recentEngagement: 0,
        primaryLanguage: 'Rust',
        topics: ['cli'],
        starCount: 200,
      }),
    ).toBe('Similar to projects in your stack');

    expect(
      explainRecommendation({
        stackSimilarity: 0,
        langAffinity: 4,
        topicAffinity: 0,
        matchedTopic: null,
        starGrowth7d: 0,
        recentEngagement: 0,
        primaryLanguage: 'Go',
        topics: [],
        starCount: 200,
      }),
    ).toBe('Because you explore Go');

    expect(
      explainRecommendation({
        stackSimilarity: 0,
        langAffinity: 0,
        topicAffinity: 0,
        matchedTopic: null,
        starGrowth7d: 0,
        recentEngagement: 0,
        primaryLanguage: 'C',
        topics: [],
        starCount: 18,
      }),
    ).toBe('New and worth discovering');
  });
});
