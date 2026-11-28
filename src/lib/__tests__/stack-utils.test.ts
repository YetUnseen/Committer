import { describe, expect, it } from 'vitest';
import { exportStackAsJson, exportStackAsMarkdown, groupStackRepositories } from '../stack-utils';
import type { StackCollection, StackRepository } from '@/types/domain';

const sampleCols: StackCollection[] = [
  { id: 'col-1', user_id: 'u1', name: 'Daily Tools', color: 'blue', sort_order: 0, created_at: '2026-01-01T00:00:00Z' },
];

const sampleRepos: StackRepository[] = [
  {
    id: 'r1',
    github_repository_id: 101,
    owner: 'sharkdp',
    name: 'bat',
    full_name: 'sharkdp/bat',
    description: 'A cat clone with wings',
    editorial_summary: null,
    github_url: 'https://github.com/sharkdp/bat',
    website_url: null,
    primary_language: 'Rust',
    topics: ['cli', 'rust'],
    star_count: 50000,
    fork_count: 1200,
    watcher_count: 300,
    license_name: 'MIT',
    default_branch: 'master',
    readme_images: [],
    preview_image: null,
    feature_highlights: [],
    install_commands: [],
    code_snippet: null,
    is_fork: false,
    is_archived: false,
    last_commit_at: '2026-11-01T00:00:00Z',
    github_created_at: '2018-01-01T00:00:00Z',
    quality_score: 90,
    moderation_status: 'approved',
    submitted_by: 'u1',
    submitted_at: '2026-11-01T00:00:00Z',
    last_synced_at: '2026-11-01T00:00:00Z',
    bookmark_id: 'b1',
    saved_at: '2026-11-20T00:00:00Z',
    collection_id: 'col-1',
    notes: null,
    availability_status: 'available',
    last_checked_at: null,
  },
  {
    id: 'r2',
    github_repository_id: 102,
    owner: 'charmbracelet',
    name: 'gum',
    full_name: 'charmbracelet/gum',
    description: 'Glamorous shell scripts',
    editorial_summary: null,
    github_url: 'https://github.com/charmbracelet/gum',
    website_url: 'https://charm.sh',
    primary_language: 'Go',
    topics: ['cli', 'shell'],
    star_count: 19000,
    fork_count: 400,
    watcher_count: 100,
    license_name: 'MIT',
    default_branch: 'main',
    readme_images: [],
    preview_image: null,
    feature_highlights: [],
    install_commands: [],
    code_snippet: null,
    is_fork: false,
    is_archived: false,
    last_commit_at: '2026-11-01T00:00:00Z',
    github_created_at: '2022-01-01T00:00:00Z',
    quality_score: 88,
    moderation_status: 'approved',
    submitted_by: 'u2',
    submitted_at: '2026-11-02T00:00:00Z',
    last_synced_at: '2026-11-02T00:00:00Z',
    bookmark_id: 'b2',
    saved_at: '2026-11-21T00:00:00Z',
    collection_id: null,
    notes: null,
    availability_status: 'available',
    last_checked_at: null,
  },
];

describe('stack-utils grouping & exports', () => {
  it('groups repositories by collection, language, and topic', () => {
    const byCol = groupStackRepositories(sampleRepos, 'collection', sampleCols);
    expect(byCol.map((g) => g.label).sort()).toEqual(['Daily Tools', 'Uncategorized']);

    const byLang = groupStackRepositories(sampleRepos, 'language', sampleCols);
    expect(byLang.map((g) => g.label).sort()).toEqual(['Go', 'Rust']);

    const byTopic = groupStackRepositories(sampleRepos, 'topic', sampleCols);
    const cliGroup = byTopic.find((g) => g.label === '#cli');
    expect(cliGroup?.items).toHaveLength(2);
  });

  it('exports stack cleanly as JSON and Markdown with clone commands', () => {
    const json = JSON.parse(exportStackAsJson(sampleRepos, sampleCols));
    expect(json.count).toBe(2);
    expect(json.repositories[0].collection).toBe('Daily Tools');
    expect(json.repositories[0].clone_command).toBe('git clone https://github.com/sharkdp/bat.git');

    const md = exportStackAsMarkdown(sampleRepos, sampleCols);
    expect(md).toContain('# My Committer Stack');
    expect(md).toContain('[sharkdp/bat](https://github.com/sharkdp/bat)');
    expect(md).toContain('git clone https://github.com/charmbracelet/gum.git');
  });
});
